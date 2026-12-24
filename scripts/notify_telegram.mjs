// Alertas automáticos do Prognostik (Telegram + feed local alerts.json, 0 €).
// Nunca imprime tokens ou chat IDs em logs.

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const AGENT_NAMES = {
  conservador: '🛡️ O Conservador',
  valor: '💎 Caçador de Valor',
  futebol: '⚽ Especialista Futebol',
  basket: '🏀 Especialista Basket',
  combinadas: '🎯 Estrategista Combinadas',
};

export function buildAlertMessages({
  settled = [],
  newPicks = [],
  newTickets = [],
  agentsState = { agents: [] },
  contextMatches = {},
  events = [],
  now = Date.now(),
}) {
  const alerts = [];
  const lines = [];
  const agById = new Map((agentsState?.agents || []).map((a) => [a.id, a]));

  // 1) Apostas de Alta Convicção (novas)
  const highConv = [];
  for (const p of newPicks) {
    if (p.legacy) continue;
    const isHigh = Number(p.fundScore ?? 0) >= 68 || p.stakeTier === 'alta' || Number(p.ev ?? 0) >= 0.045;
    if (isHigh) highConv.push(p);
  }
  for (const tk of newTickets) {
    if (tk.legacy) continue;
    if (Number(tk.fundScore ?? 0) >= 65 || tk.stakeTier === 'alta') highConv.push(tk);
  }
  for (const x of highConv.slice(0, 6)) {
    const agName = AGENT_NAMES[x.agentId] || x.agentId || 'Agente';
    const isCombo = Array.isArray(x.legs);
    const title = isCombo ? `${agName}: ${x.title}` : `${agName}: ${x.label}`;
    const matchTxt = isCombo ? `${x.legs.length} jogos` : `${x.home} - ${x.away}`;
    const fundTxt = x.fundScore != null ? ` · Fund. ${x.fundScore}/100` : '';
    const reason = !isCombo && x.scouting?.reasons?.[0] ? ` · ${x.scouting.reasons[0]}` : '';
    const body = `${matchTxt} @${Number(x.odd).toFixed(2)} · Stake ${Number(x.stake).toFixed(2)}€${fundTxt}${reason}`;
    alerts.push({
      id: `conv_${x.id}`,
      type: 'conviction',
      at: now,
      title,
      body,
      badge: '🔥 Alta convicção',
    });
    lines.push(`🔥 <b>${esc(title)}</b>\n${esc(body)}`);
  }

  // 2) Resultados Fechados (GREEN / RED / VOID)
  for (const x of (settled || []).filter((s) => !s.legacy).slice(0, 8)) {
    const ag = agById.get(x.agentId || (x.legs ? 'combinadas' : 'valor'));
    const agName = AGENT_NAMES[ag?.id] || ag?.name || 'Agente';
    const ic = x.status === 'GREEN' ? '🟢' : x.status === 'RED' ? '🔴' : '⚪';
    const pnlNum = Number(x.pnl) || 0;
    const pnlTxt = `${pnlNum >= 0 ? '+' : ''}${pnlNum.toFixed(2)}€`;
    const title = `${ic} ${x.status} (${pnlTxt}) — ${agName}`;
    const body = `${x.label || x.title}${x.home ? ` (${x.home} - ${x.away})` : ''}${x.score ? ` · 🏁 ${x.score}` : ''}${ag ? ` · Banca ${Number(ag.bankCurrent).toFixed(2)}€` : ''}`;
    alerts.push({
      id: `set_${x.id}_${x.status}`,
      type: 'settled',
      at: now,
      title,
      body,
      badge: `${ic} ${x.status}`,
    });
    lines.push(`${ic} <b>${esc(x.status)} ${esc(pnlTxt)}</b> — ${esc(agName)}\n${esc(body)}`);
  }

  // 3) Baixas Críticas (estrelas OUT nos próximos jogos)
  const critFound = [];
  for (const ev of events || []) {
    const ctx = contextMatches?.[String(ev.id)];
    if (!ctx) continue;
    for (const side of ['home', 'away']) {
      const teamCtx = ctx[side];
      const critList = (teamCtx?.injuries || []).filter(
        (j) => j.impact === 'alto' && !/questionable|day-to-day/i.test(j.status || '')
      );
      if (!critList.length) continue;
      critFound.push({
        id: `inj_${ev.id}_${side}_${critList[0].name}`.replace(/\s+/g, '_').toLowerCase(),
        team: side === 'home' ? ev.home_team : ev.away_team,
        match: `${ev.home_team} - ${ev.away_team}`,
        player: critList[0],
        count: critList.length,
      });
    }
  }
  for (const ci of critFound.slice(0, 3)) {
    const title = `🚑 Baixa crítica: ${ci.team}`;
    const body = `${ci.player.name}${ci.player.statSummary ? ` (${ci.player.statSummary})` : ''} — ${ci.player.status} para ${ci.match}`;
    alerts.push({
      id: ci.id,
      type: 'injury',
      at: now,
      title,
      body,
      badge: '🚑 Baixa crítica',
    });
    lines.push(`🚑 <b>${esc(title)}</b>\n${esc(body)}`);
  }

  const telegramText = lines.length
    ? `<b>📊 Prognostik — Atualização</b>\n\n${lines.join('\n\n')}`
    : '';
  return { alerts, telegramText };
}

export async function sendTelegramAlert(text, env = process.env) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(env?.TELEGRAM_CHAT_ID || '').trim();
  if (!text) return { sent: false, reason: 'empty' };
  if (!token || !chatId) {
    console.log('[TELEGRAM] Secrets TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID não configurados (alerta guardado apenas em alerts.json).');
    return { sent: false, reason: 'missing_secrets' };
  }
  const redact = (msg) => String(msg ?? '').replaceAll(token, '[REDACTED]');
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 3900),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.warn(`[TELEGRAM] Falha HTTP ${res.status} ao enviar alerta.`);
      return { sent: false, reason: `http_${res.status}` };
    }
    console.log('[TELEGRAM] Alerta enviado com sucesso.');
    return { sent: true };
  } catch (err) {
    console.warn(`[TELEGRAM] Erro ao enviar alerta: ${redact(err?.message || err)}`);
    return { sent: false, reason: 'network_error' };
  }
}
