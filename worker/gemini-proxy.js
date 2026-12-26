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
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Prognostik-Invite, X-Prognostik-Sync',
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

const SITE_BASE = 'https://luisxmoura.github.io/prognostik';
const EUROLEAGUE_LIVE_URL = 'https://feeds.incrowdsports.com/provider/euroleague-feeds/v2/competitions/E/seasons/E2026/games?limit=400';
const TG_ESPN_LEAGUES = [
  { path: 'basketball/nba', sport: 'B', league: 'NBA' },
  { path: 'soccer/por.1', sport: 'F', league: 'Primeira Liga' },
  { path: 'soccer/eng.1', sport: 'F', league: 'Premier League' },
  { path: 'soccer/esp.1', sport: 'F', league: 'La Liga' },
  { path: 'soccer/ita.1', sport: 'F', league: 'Serie A' },
  { path: 'soccer/ger.1', sport: 'F', league: 'Bundesliga' },
  { path: 'soccer/fra.1', sport: 'F', league: 'Ligue 1' },
];

const escTg = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const normTg = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

async function fetchSiteJson(file) {
  const res = await fetch(`${SITE_BASE}/${file}`, {
    cf: { cacheTtl: 30 },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return null;
  return res.json();
}

async function replyTg(chatId, html, token) {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: String(html || '').slice(0, 3900),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(8000),
  });
  return res.ok;
}

async function handleTelegramUpdate(request, env) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return json({ error: 'TELEGRAM_BOT_TOKEN não configurado no Worker.' }, 503, '');

  const whSecret = String(env?.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (whSecret) {
    const provided = (request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '').trim();
    if (!provided || !safeEqual(provided, whSecret)) {
      return json({ error: 'Webhook secret inválido.' }, 401, '');
    }
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return json({ ok: true }, 200, '');
  }
  const msg = update?.message || update?.edited_message;
  const chatId = String(msg?.chat?.id || '').trim();
  const rawText = String(msg?.text || '').trim();
  if (!chatId || !rawText) return json({ ok: true }, 200, '');

  const allowedChat = String(env?.TELEGRAM_CHAT_ID || '').trim();
  if (allowedChat && !safeEqual(chatId, allowedChat)) {
    await replyTg(chatId, '🔒 Este bot é privado do proprietário do Prognostik.', token);
    return json({ ok: true }, 200, '');
  }

  const cmd = rawText.split(/\s+/)[0].toLowerCase().replace(/@[a-z0-9_]+$/i, '');

  try {
    if (cmd === '/start' || cmd === '/ajuda' || cmd === '/help') {
      const help = [
        '🤖 <b>Prognostik Bot — Comandos</b>',
        '',
        '/hoje — Jogos das próximas 24h e picks dos agentes',
        '/ouro — Aposta Ouro, Dobradinha (~2x) e Combinada de Ouro',
        '/jogo <equipa> — Ficha rápida (odds, 11, lesões e H2H)',
        '/agentes — Banca combinada, ranking, ROI e CLV',
        '/combinadas — As 5 combinadas guardadas mais recentes',
        '/aovivo — Jogos a decorrer agora (ESPN + EuroLeague)',
        '/alertas — Últimos alertas (convicção, fechos, baixas)',
        '',
        '💬 Ou escreve qualquer pergunta livre (ex.: <i>"analisa Arsenal"</i>, <i>"lesões Hawks"</i>, <i>"melhor aposta hoje"</i>) para falar com a IA!',
      ].join('\n');
      await replyTg(chatId, help, token);
      return json({ ok: true }, 200, '');
    }

    if (cmd === '/agentes' || cmd === '/banca') {
      const agData = await fetchSiteJson('agents.json');
      const agents = [...(agData?.agents || [])].sort((a, b) => (+b.bankCurrent || 100) - (+a.bankCurrent || 100));
      if (!agents.length) {
        await replyTg(chatId, 'Sem dados de agentes disponíveis neste momento.', token);
        return json({ ok: true }, 200, '');
      }
      const totStart = agents.reduce((s, a) => s + (+a.bankStart || 100), 0);
      const totBank = agents.reduce((s, a) => s + (+a.bankCurrent || 100), 0);
      const totPnl = totBank - totStart;
      const lines = [
        `💼 <b>Banca Combinada:</b> ${totBank.toFixed(2)}€ (${totPnl >= 0 ? '+' : ''}${totPnl.toFixed(2)}€ vs ${totStart.toFixed(0)}€)`,
        '',
        ...agents.map((a, i) => {
          const st = a.stats || {};
          const pl = (+a.bankCurrent || 100) - (+a.bankStart || 100);
          const roi = st.staked ? `${st.roi >= 0 ? '+' : ''}${(st.roi * 100).toFixed(1)}%` : '—';
          const clv = st.clvCount ? ` · CLV ${st.clvAvg >= 0 ? '+' : ''}${(st.clvAvg * 100).toFixed(1)}%` : '';
          const rng = a.strategy?.mode === 'combos' ? '4€–8€' : '5€–10€';
          return `${i + 1}. ${a.icon || ''} <b>${escTg(a.name)}</b>: ${(+a.bankCurrent || 100).toFixed(2)}€ (${pl >= 0 ? '+' : ''}${pl.toFixed(2)}€)\n   ${st.greens || 0}G/${st.reds || 0}R · ROI ${roi}${clv} · Gestão ${rng}`;
        }),
      ];
      await replyTg(chatId, lines.join('\n'), token);
      return json({ ok: true }, 200, '');
    }

    if (cmd === '/combinadas') {
      const ch = await fetchSiteJson('combos_history.json');
      const day = ch?.days?.[0];
      if (!day?.combos?.length) {
        await replyTg(chatId, 'Ainda não há combinadas guardadas.', token);
        return json({ ok: true }, 200, '');
      }
      const lines = [`🎯 <b>5 Combinadas Guardadas (${escTg(day.date)})</b>`, ''];
      for (const c of day.combos) {
        const ic = c.status === 'GREEN' ? '🟢' : c.status === 'RED' ? '🔴' : c.status === 'VOID' ? '⚪' : '⏳';
        const legsTxt = (c.legs || []).map((l) => `   • ${escTg(l.label)} (${escTg(l.home)} - ${escTg(l.away)}) @${(+l.odd).toFixed(2)}${l.score ? ` [${escTg(l.score)}]` : ''}`).join('\n');
        lines.push(`${ic} <b>#${c.idx} ${escTg(c.name)}</b> — Odd @${(+c.odd).toFixed(2)} (prob. ${((+c.pModel || 0) * 100).toFixed(1)}%)\n${legsTxt}`);
      }
      await replyTg(chatId, lines.join('\n'), token);
      return json({ ok: true }, 200, '');
    }

    if (cmd === '/alertas') {
      const al = await fetchSiteJson('alerts.json');
      const list = (al?.alerts || []).slice(0, 5);
      if (!list.length) {
        await replyTg(chatId, 'Sem alertas registados neste momento.', token);
        return json({ ok: true }, 200, '');
      }
      const lines = ['🔔 <b>Últimos Alertas Prognostik</b>', '', ...list.map((a) => `<b>${escTg(a.title)}</b>\n${escTg(a.body)}`)];
      await replyTg(chatId, lines.join('\n\n'), token);
      return json({ ok: true }, 200, '');
    }

    if (cmd === '/aovivo') {
      const liveList = [];
      const [espnRes, euRes] = await Promise.all([
        Promise.allSettled(
          TG_ESPN_LEAGUES.map(async (lg) => {
            const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${lg.path}/scoreboard`, { signal: AbortSignal.timeout(5000) });
            if (!r.ok) return [];
            const d = await r.json();
            const hits = [];
            for (const ev of d?.events || []) {
              const comp = ev?.competitions?.[0];
              if (comp?.status?.type?.state !== 'in') continue;
              const cs = comp?.competitors || [];
              if (cs.length !== 2) continue;
              const h = cs.find((c) => c.homeAway === 'home') || cs[0];
              const a = cs.find((c) => c.homeAway === 'away') || cs[1];
              hits.push(`🔴 <b>${escTg(lg.league)}</b>: ${escTg(h?.team?.shortDisplayName || h?.team?.displayName)} <b>${escTg(h?.score || '0')}-${escTg(a?.score || '0')}</b> ${escTg(a?.team?.shortDisplayName || a?.team?.displayName)} (${escTg(comp?.status?.displayClock || comp?.status?.type?.shortDetail || 'Ao vivo')})`);
            }
            return hits;
          })
        ),
        fetch(EUROLEAGUE_LIVE_URL, { signal: AbortSignal.timeout(5000) })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) =>
            (d?.data || [])
              .filter((g) => String(g?.status || '').toLowerCase() === 'live')
              .map((g) => `🔴 <b>EuroLeague</b>: ${escTg(g.home?.name)} <b>${g.home?.score ?? 0}-${g.away?.score ?? 0}</b> ${escTg(g.away?.name)} (${escTg(g.minute || 'Ao vivo')})`)
          )
          .catch(() => []),
      ]);
      for (const r of espnRes) if (r.status === 'fulfilled') liveList.push(...r.value);
      liveList.push(...(euRes || []));
      const out = liveList.length
        ? `📡 <b>Jogos ao Vivo Agora (${liveList.length})</b>\n\n${liveList.slice(0, 15).join('\n')}`
        : '📡 Sem jogos a decorrer neste momento nas ligas monitorizadas.';
      await replyTg(chatId, out, token);
      return json({ ok: true }, 200, '');
    }

    if (cmd === '/ouro') {
      const [sim, odds, ctxData] = await Promise.all([
        fetchSiteJson('sim.json'),
        fetchSiteJson('odds.json'),
        fetchSiteJson('context.json'),
      ]);
      const now = Date.now();
      const maxT = now + 40 * 36e5;
      const pend = (sim?.picks || []).filter((p) => {
        if (p.legacy || p.status !== 'PENDING') return false;
        const t = Date.parse(p.commenceTime || '');
        return Number.isFinite(t) && t >= now - 15 * 60 * 1000 && t <= maxT;
      });
      // Contar consenso por evento+seleção
      const grp = new Map();
      for (const p of pend) {
        const k = `${p.eventId}:${p.market}:${p.side}`;
        const cur = grp.get(k) || { p, count: 0, agents: [] };
        cur.count++;
        cur.agents.push(p.agentId);
        grp.set(k, cur);
      }
      const sorted = [...grp.values()].sort(
        (a, b) => (b.count - a.count) || ((b.p.fundScore || 0) + (b.p.ev || 0) * 300) - ((a.p.fundScore || 0) + (a.p.ev || 0) * 300)
      );
      const best = sorted[0];
      if (!best) {
        await replyTg(chatId, '👑 Sem Aposta Ouro pendente nas próximas 40h — consulta /hoje para ver os jogos disponíveis.', token);
        return json({ ok: true }, 200, '');
      }
      const byEv = new Map();
      for (const item of sorted) {
        const eid = String(item.p.eventId || '');
        if (eid && !byEv.has(eid)) byEv.set(eid, item);
      }
      const uniq = [...byEv.values()];
      let dbl = null, dblDist = 1e9;
      for (let i = 0; i < uniq.length; i++) {
        for (let j = i + 1; j < uniq.length; j++) {
          const o = (+uniq[i].p.odd) * (+uniq[j].p.odd);
          const inBand = o >= 1.80 && o <= 2.45;
          const score = (inBand ? 0 : 10) + Math.abs(o - 2.00) - (uniq[i].count + uniq[j].count) * 0.08;
          if (score < dblDist) { dblDist = score; dbl = [uniq[i], uniq[j]]; }
        }
      }
      const combo = uniq.length >= 3 ? uniq.slice(0, 3) : (uniq.length === 2 ? uniq.slice(0, 2) : null);

      const p = best.p;
      const ctx = ctxData?.matches?.[String(p.eventId)];
      const dt = new Date(p.commenceTime).toLocaleString('pt-PT', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' });
      const lines = [
        '👑 <b>Aposta Ouro (Hoje / Amanhã)</b>',
        `<b>${escTg(p.label)}</b> · <b>@${(+p.odd).toFixed(2)}</b>`,
        `${escTg(p.home)} - ${escTg(p.away)} (${escTg(p.league || '')})`,
        `🕒 ${escTg(dt)} · Consenso: ${best.count} agente(s) (${escTg(best.agents.join(', '))})`,
        `📊 Fund. ${p.fundScore ?? '—'}/100 · Prob. ${((+p.pModel || 0) * 100).toFixed(1)}% · EV ${(+p.ev || 0) >= 0 ? '+' : ''}${((+p.ev || 0) * 100).toFixed(1)}%`,
      ];
      if (p.scouting?.reasons?.length) lines.push(`🎯 ${escTg(p.scouting.reasons.slice(0, 3).join(' · '))}`);
      if (ctx?.home?.injuryImpact?.critical || ctx?.away?.injuryImpact?.critical) {
        lines.push(`🚑 Casa: ${escTg(ctx.home?.injuryImpact?.summary || 'OK')}\n🚑 Fora: ${escTg(ctx.away?.injuryImpact?.summary || 'OK')}`);
      }
      if (dbl) {
        const dOdd = ((+dbl[0].p.odd) * (+dbl[1].p.odd)).toFixed(2);
        lines.push('', `⚡ <b>Dobradinha de Ouro (~2×) · @${dOdd}</b>`);
        for (const x of dbl) lines.push(`• ${escTg(x.p.label)} (${escTg(x.p.home)} - ${escTg(x.p.away)}) <b>@${(+x.p.odd).toFixed(2)}</b>`);
      }
      if (combo) {
        const cOdd = combo.reduce((pr, x) => pr * (+x.p.odd || 1), 1).toFixed(2);
        lines.push('', `🏆 <b>Combinada de Ouro (${combo.length} jogos) · @${cOdd}</b>`);
        for (const x of combo) lines.push(`• ${escTg(x.p.label)} (${escTg(x.p.home)} - ${escTg(x.p.away)}) <b>@${(+x.p.odd).toFixed(2)}</b>`);
      }
      await replyTg(chatId, lines.join('\n'), token);
      return json({ ok: true }, 200, '');
    }

    if (cmd === '/jogo') {
      const arg = rawText.replace(/^\/jogo(?:@[a-z0-9_]+)?\s*/i, '').trim();
      if (!arg) {
        await replyTg(chatId, 'Usa: <code>/jogo Arsenal</code> ou <code>/jogo Lakers</code>', token);
        return json({ ok: true }, 200, '');
      }
      const [odds, ctxData] = await Promise.all([fetchSiteJson('odds.json'), fetchSiteJson('context.json')]);
      const q = normTg(arg);
      const ev = (odds?.events || [])
        .filter((e) => normTg(`${e.home_team} ${e.away_team}`).includes(q))
        .sort((a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time))[0];
      if (!ev) {
        await replyTg(chatId, `Não encontrei jogos ativos para <b>${escTg(arg)}</b>.`, token);
        return json({ ok: true }, 200, '');
      }
      const ctx = ctxData?.matches?.[String(ev.id)];
      const dt = new Date(ev.commence_time).toLocaleString('pt-PT', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' });
      const h2h = ev.bookmakers?.[0]?.markets?.find((m) => m.key === 'h2h')?.outcomes || [];
      const hO = h2h.find((o) => o.name === ev.home_team)?.price;
      const dO = h2h.find((o) => o.name === 'Draw')?.price;
      const aO = h2h.find((o) => o.name === ev.away_team)?.price;
      const lines = [
        `🏟️ <b>${escTg(ev.home_team)} - ${escTg(ev.away_team)}</b>`,
        `🏆 ${escTg(ev.sport_title)} · 🕒 ${escTg(dt)}`,
        h2h.length ? `💰 1X2: ${h2h.map((o) => `${escTg(o.name)} <b>@${o.price}</b>`).join(' · ')}` : '',
        hO && dO && aO ? `🛡️ 1X <b>@${(1 / (1 / hO + 1 / dO)).toFixed(2)}</b> · X2 <b>@${(1 / (1 / dO + 1 / aO)).toFixed(2)}</b>` : '',
      ].filter(Boolean);
      if (ctx) {
        lines.push('');
        const fmtSide = (lbl, t) => {
          if (!t) return '';
          const parts = [`<b>${escTg(lbl)}</b>${t.rank ? ` (#${t.rank})` : ''}: ${escTg(t.record || '—')}${t.splitRec ? ` | Split ${escTg(t.splitRec)}` : ''}${t.form ? ` | Forma ${escTg(t.form)}` : ''}`];
          if (t.injuryImpact?.summary) parts.push(`   🚑 ${escTg(t.injuryImpact.summary)}`);
          if (t.starters?.length) parts.push(`   👥 ${t.startersMatch ? `(${escTg(t.startersMatch)}) ` : ''}${escTg(t.starters.slice(0, 6).join(', '))}${t.starters.length > 6 ? '...' : ''}`);
          return parts.join('\n');
        };
        lines.push(fmtSide(ev.home_team, ctx.home));
        lines.push(fmtSide(ev.away_team, ctx.away));
        if (ctx.h2h?.summary) lines.push(`⚔️ H2H: ${escTg(ctx.h2h.summary)}`);
      }
      await replyTg(chatId, lines.filter(Boolean).join('\n'), token);
      return json({ ok: true }, 200, '');
    }

    if (cmd === '/hoje') {
      const [odds, sim] = await Promise.all([fetchSiteJson('odds.json'), fetchSiteJson('sim.json')]);
      const now = Date.now();
      const next24 = (odds?.events || [])
        .filter((e) => {
          const t = Date.parse(e.commence_time || '');
          return t >= now - 15 * 60 * 1000 && t <= now + 24 * 36e5;
        })
        .sort((a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time))
        .slice(0, 8);
      const pend = (sim?.picks || []).filter((p) => !p.legacy && p.status === 'PENDING').slice(0, 5);
      const lines = ['📅 <b>Próximas 24h &amp; Apostas dos Agentes</b>', ''];
      if (pend.length) {
        lines.push('<b>🤖 Picks pendentes dos agentes:</b>');
        for (const p of pend) {
          const fTxt = p.fundScore != null ? ` · Fund. ${p.fundScore}` : '';
          lines.push(`• ${escTg(p.label)} (${escTg(p.home)} - ${escTg(p.away)}) @${(+p.odd).toFixed(2)} · Stake ${(+p.stake).toFixed(2)}€${fTxt}`);
        }
        lines.push('');
      }
      if (next24.length) {
        lines.push('<b>🏟️ Jogos nas próximas 24h:</b>');
        for (const e of next24) {
          const hh = new Date(e.commence_time).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' });
          lines.push(`• ${hh} · ${escTg(e.sport_title)}: ${escTg(e.home_team)} - ${escTg(e.away_team)}`);
        }
      } else {
        lines.push('Sem jogos agendados nas próximas 24h.');
      }
      await replyTg(chatId, lines.join('\n'), token);
      return json({ ok: true }, 200, '');
    }

    // Pergunta livre -> Consultor IA (Workers AI / Gemini) com dados reais + 7 pilares
    const [odds, ctxData, agData, sim] = await Promise.all([
      fetchSiteJson('odds.json'),
      fetchSiteJson('context.json'),
      fetchSiteJson('agents.json'),
      fetchSiteJson('sim.json'),
    ]);
    const qNorm = normTg(rawText);
    const qTokens = qNorm.split(' ').filter((w) => w.length >= 4);
    const allEvs = odds?.events || [];
    const matched = allEvs
      .filter((e) => {
        const hay = normTg(`${e.home_team} ${e.away_team} ${e.sport_title}`);
        return qTokens.some((t) => hay.includes(t));
      })
      .slice(0, 2)
      .map((e) => {
        const h2hBook = e.bookmakers?.[0]?.markets?.find((m) => m.key === 'h2h')?.outcomes || [];
        return {
          jogo: `${e.home_team} - ${e.away_team}`,
          liga: e.sport_title,
          data: e.commence_time,
          odds: h2hBook.map((o) => `${o.name} @${o.price}`),
          contexto: ctxData?.matches?.[String(e.id)] || null,
        };
      });
    const agSummary = (agData?.agents || []).map((a) => ({
      nome: a.name,
      banca: a.bankCurrent,
      G: a.stats?.greens || 0,
      R: a.stats?.reds || 0,
    }));
    const pendPicks = (sim?.picks || [])
      .filter((p) => !p.legacy && p.status === 'PENDING')
      .slice(0, 5)
      .map((p) => ({ ag: p.agentId, jogo: `${p.home} - ${p.away}`, pick: p.label, odd: p.odd, stake: p.stake, fund: p.fundScore }));

    const sys = `És o Bot Telegram do Prognostik. Responde sempre em português europeu, conciso (máx. 12 linhas), direto e usando APENAS os dados reais fornecidos. Não recomendes underdogs extremos (@8+). Menciona estatísticas reais (remates à baliza, FG%/3P%, defesa, baixas críticas, H2H, descanso/B2B) se existirem.\nDados: ${JSON.stringify({ jogosRelevantes: matched, agentes: agSummary, picksPendentes: pendPicks })}`;
    const contents = [{ role: 'user', parts: [{ text: rawText }] }];
    const aiRes = env?.GEMINI_API_KEY
      ? await runGemini(sys, contents, env.GEMINI_API_KEY)
      : await runWorkersAI(sys, contents, env.AI);
    const formatted = escTg(aiRes.text).replace(/\*\*(.*?)\*\*/g, '<b>$1</b>');
    await replyTg(chatId, formatted, token);
  } catch (e) {
    await replyTg(chatId, `⚠️ Erro temporário ao processar pedido: ${escTg(e?.message || 'desconhecido')}`, token);
  }
  return json({ ok: true }, 200, '');
}

const MAX_SYNC_BYTES = 120_000;

async function hashSyncKey(rawCode) {
  const norm = String(rawCode || '').trim().toLowerCase();
  if (norm.length < 6 || norm.length > 64) return '';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`prognostik:${norm}`));
  return 'sync:' + [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sanitizeSyncState(raw) {
  const bankIn = raw?.bank;
  const betsIn = Array.isArray(bankIn?.bets) ? bankIn.bets.slice(0, 500) : [];
  const start = Number.isFinite(+bankIn?.start) && +bankIn.start > 0 ? +bankIn.start : 100;
  const favTeams = Array.isArray(raw?.favTeams)
    ? [...new Set(raw.favTeams.map((x) => String(x || '').trim().slice(0, 80)).filter(Boolean))].slice(0, 100)
    : [];
  const sl = Number(raw?.riskCfg?.stopLossPct);
  const mx = Number(raw?.riskCfg?.maxStakePct);
  const riskCfg = {
    stopLossPct: Number.isFinite(sl) && sl >= 1 && sl <= 50 ? sl : 5,
    maxStakePct: Number.isFinite(mx) && mx >= 0.5 && mx <= 10 ? mx : 2,
  };
  const updatedAt = Number.isFinite(+raw?.updatedAt) && +raw.updatedAt > 0 ? Math.floor(+raw.updatedAt) : Date.now();
  return {
    updatedAt,
    bank: { start, bets: betsIn },
    favTeams,
    riskCfg,
    bankAutoSettle: raw?.bankAutoSettle !== false,
    casa: String(raw?.casa || 'best').slice(0, 32),
  };
}

async function handleCloudSync(request, env, origin) {
  if (!isAllowedOrigin(origin)) return json({ error: 'Origem não autorizada.' }, 403, '');
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!checkRateLimit(ip)) return json({ error: 'Demasiados pedidos. Aguarda alguns segundos.' }, 429, origin);
  if (!env?.SYNC_KV) return json({ error: 'Armazenamento de sincronização não configurado.' }, 503, origin);

  const key = await hashSyncKey(request.headers.get('X-Prognostik-Sync') || '');
  if (!key) return json({ error: 'Código de sincronização inválido (mín. 6 caracteres).' }, 400, origin);

  if (request.method === 'GET') {
    const stored = await env.SYNC_KV.get(key, { type: 'json' });
    return json({ ok: true, state: stored || null }, 200, origin);
  }

  if (request.method !== 'PUT' && request.method !== 'POST') {
    return json({ error: 'Método não permitido. Usa GET, PUT ou POST.' }, 405, origin);
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_SYNC_BYTES) return json({ error: 'Dados demasiado grandes.' }, 413, origin);
  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: 'JSON inválido.' }, 400, origin);
  }
  const cleanState = sanitizeSyncState(payload);
  const existing = await env.SYNC_KV.get(key, { type: 'json' });
  if (!payload?.force && existing && Number(existing.updatedAt || 0) > cleanState.updatedAt) {
    return json({ ok: true, conflict: true, state: existing }, 200, origin);
  }
  await env.SYNC_KV.put(key, JSON.stringify(cleanState));
  return json({ ok: true, state: cleanState }, 200, origin);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/telegram' && request.method === 'POST') {
      return handleTelegramUpdate(request, env);
    }

    const origin = request.headers.get('Origin') || '';
    const allowed = isAllowedOrigin(origin);

    if (request.method === 'OPTIONS') {
      if (!allowed) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (url.pathname === '/sync') {
      return handleCloudSync(request, env, origin);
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
