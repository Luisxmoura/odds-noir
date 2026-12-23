// Cloudflare Worker — Consultor IA gratuito sem expor chaves no GitHub Pages
// Suporta dois motores automaticamente:
//   1) Se env.GEMINI_API_KEY existir como Secret -> usa Gemini 2.5 Flash
//   2) Caso contrário -> usa Cloudflare Workers AI (env.AI): Google Gemma 4 26B A4B (fallback Llama 3.1 8B Fast)

const GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const WORKERS_AI_MODELS = ['@cf/google/gemma-4-26b-a4b-it', '@cf/meta/llama-3.1-8b-instruct-fast'];
const MAX_BODY_BYTES = 24000;
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;

const ipBuckets = new Map();

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (origin === 'https://luisxmoura.github.io') return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  return false;
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Prognostik-Invite',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...(origin ? corsHeaders(origin) : {}),
    },
  });
}

function safeEqual(a, b) {
  const ea = new TextEncoder().encode(String(a));
  const eb = new TextEncoder().encode(String(b));
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

function checkRateLimit(ip) {
  const now = Date.now();
  const prev = (ipBuckets.get(ip) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (prev.length >= RATE_LIMIT_MAX) {
    ipBuckets.set(ip, prev);
    return false;
  }
  prev.push(now);
  ipBuckets.set(ip, prev);
  if (ipBuckets.size > 2000) {
    for (const [k, arr] of ipBuckets.entries()) {
      const fresh = arr.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (!fresh.length) ipBuckets.delete(k);
      else ipBuckets.set(k, fresh);
    }
  }
  return true;
}

function sanitizeContents(rawContents) {
  if (!Array.isArray(rawContents)) return [];
  return rawContents
    .slice(-8)
    .map((m) => {
      const role = m?.role === 'model' ? 'model' : 'user';
      const txt = String(m?.parts?.[0]?.text ?? m?.text ?? '').slice(0, 1500).trim();
      return txt ? { role, parts: [{ text: txt }] } : null;
    })
    .filter(Boolean);
}

async function runGemini(systemPrompt, contents, apiKey) {
  const body = {
    contents,
    generationConfig: {
      temperature: 0.7,
      maxOutputTokens: 550,
    },
  };
  if (systemPrompt) {
    body.system_instruction = { parts: [{ text: systemPrompt }] };
  }
  const res = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': String(apiKey).trim(),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text) throw new Error('Gemini devolveu resposta vazia.');
  return { text, provider: GEMINI_MODEL };
}

async function runWorkersAI(systemPrompt, contents, aiBinding) {
  const messages = [];
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt });
  }
  for (const m of contents) {
    messages.push({
      role: m.role === 'model' ? 'assistant' : 'user',
      content: m.parts[0].text,
    });
  }
  let lastErr = null;
  for (const model of WORKERS_AI_MODELS) {
    try {
      const out = await aiBinding.run(model, {
        messages,
        max_tokens: 550,
        temperature: 0.7,
      });
      const text = out?.response || out?.choices?.[0]?.message?.content || '';
      if (text && String(text).trim()) {
        return { text: String(text).trim(), provider: model };
      }
      lastErr = new Error(`${model} devolveu resposta vazia`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Workers AI indisponível.');
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = isAllowedOrigin(origin);

    if (request.method === 'OPTIONS') {
      if (!allowed) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (!allowed) {
      return json({ error: 'Origem não autorizada.' }, 403, '');
    }

    if (request.method !== 'POST') {
      return json({ error: 'Método não permitido. Usa POST.' }, 405, origin);
    }

    if (env?.INVITE_TOKEN) {
      const provided = (request.headers.get('X-Prognostik-Invite') || '').trim();
      if (!provided || !safeEqual(provided, String(env.INVITE_TOKEN).trim())) {
        return json({ error: 'Convite necessário ou inválido para usar a IA na cloud.' }, 401, origin);
      }
    }

    if (!env?.GEMINI_API_KEY && !env?.AI) {
      return json({ error: 'Nenhum motor IA configurado (GEMINI_API_KEY ou binding AI).' }, 503, origin);
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!checkRateLimit(ip)) {
      return json({ error: 'Demasiados pedidos. Aguarda alguns segundos.' }, 429, origin);
    }

    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) {
      return json({ error: 'Pedido demasiado grande.' }, 413, origin);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return json({ error: 'JSON inválido.' }, 400, origin);
    }

    const systemPrompt = String(payload?.systemPrompt || '').slice(0, 10000);
    const contents = sanitizeContents(payload?.contents);
    if (!contents.length) {
      return json({ error: 'Mensagem vazia.' }, 400, origin);
    }

    try {
      const result = env.GEMINI_API_KEY
        ? await runGemini(systemPrompt, contents, env.GEMINI_API_KEY)
        : await runWorkersAI(systemPrompt, contents, env.AI);
      return json(result, 200, origin);
    } catch (e) {
      return json({ error: e?.message || 'Falha ao contactar o motor IA.' }, 502, origin);
    }
  },
};
