// Cloudflare Worker — Proxy seguro para Gemini 2.5 Flash (sem expor a chave no GitHub Pages)
// Deploy gratuito em https://workers.cloudflare.com (100 000 req/dia no plano free)
// Secret obrigatório: GEMINI_API_KEY

const GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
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
    'Access-Control-Allow-Headers': 'Content-Type',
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

    if (!env?.GEMINI_API_KEY) {
      return json({ error: 'Secret GEMINI_API_KEY ainda não configurado neste Worker.' }, 503, origin);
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

    let res;
    try {
      res = await fetch(GEMINI_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': String(env.GEMINI_API_KEY).trim(),
        },
        body: JSON.stringify(body),
      });
    } catch {
      return json({ error: 'Falha ao contactar a API Gemini.' }, 502, origin);
    }

    if (!res.ok) {
      return json({ error: `Erro Gemini HTTP ${res.status}` }, res.status >= 500 ? 502 : res.status, origin);
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) {
      return json({ error: 'Gemini devolveu resposta vazia.' }, 502, origin);
    }

    return json({ text }, 200, origin);
  },
};
