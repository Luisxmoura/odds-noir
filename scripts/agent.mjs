// Agente Odds Noir: aprende com os resultados reais das apostas simuladas
// e ajusta a estratégia de seleção (filtros, pesos por segmento e stake) todos os dias.
import { existsSync, readFileSync } from 'node:fs';

export const DEFAULT_STRATEGY = {
  minProb: 0.4, // probabilidade mínima calibrada para apostar
  minEdge: 0.005, // EV mínimo (odd melhor do mercado vs prob. sem margem)
  minOdd: 1.3,
  maxOdd: 3.2,
  stakePct: 0.01, // % da banca por aposta simples
  picksPerSport: 3,
  weights: {}, // peso por segmento desporto|mercado|faixa de odd
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
export const oddTier = (o) => (o < 1.5 ? 'fav' : o < 2.15 ? 'mid' : 'dog');
export const segKey = (p) => `${p.sport}|${p.market === 'totals' ? 'totals' : 'h2h'}|${oddTier(p.odd)}`;

const SPORT = { B: 'Basquetebol', F: 'Futebol', T: 'Ténis' };
const MKT = { h2h: 'Vencedor', totals: 'Totais' };
const TIER = { fav: 'favoritos <1.50', mid: 'odds 1.50–2.15', dog: 'underdogs >2.15' };
export function segLabel(k) {
  const [s, m, t] = k.split('|');
  return `${SPORT[s] || s} · ${MKT[m] || m} · ${TIER[t] || t}`;
}

export function loadAgent(path) {
  const base = { createdAt: Date.now(), strategy: { ...DEFAULT_STRATEGY, weights: {} }, journal: [] };
  if (!existsSync(path)) return base;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    return {
      ...base,
      ...raw,
      strategy: { ...DEFAULT_STRATEGY, ...(raw.strategy || {}), weights: { ...(raw.strategy?.weights || {}) } },
      journal: Array.isArray(raw.journal) ? raw.journal : [],
      ...(raw.strategy?.minEdge < 0.005 ? { strategy: { ...DEFAULT_STRATEGY, ...raw.strategy, minEdge: 0.005 } } : {}),
    };
  } catch {
    return base;
  }
}

export const segWeight = (agent, p) => agent.strategy.weights[segKey(p)] ?? 1;

// Revisão diária: analisa o que foi liquidado, tira lições e ajusta a estratégia.
export function runDailyReview(agent, sim, settledNow) {
  const s = agent.strategy;
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const lessons = [];
  const changes = [];

  // 1) Desempenho dos últimos 30 dias por segmento
  const recent = sim.picks.filter(
    (p) => (p.status === 'GREEN' || p.status === 'RED') && p.settledAt > now - 30 * 864e5
  );
  const seg = {};
  for (const p of recent) {
    const k = segKey(p);
    const g = (seg[k] ||= { n: 0, w: 0, exp: 0, pnl: 0, st: 0 });
    g.n++;
    if (p.status === 'GREEN') g.w++;
    g.exp += Number(p.pModel) || 0.5;
    g.pnl += Number(p.pnl) || 0;
    g.st += Number(p.stake) || 1;
  }
  for (const [k, g] of Object.entries(seg)) {
    if (g.n < 30) continue;
    const roi = g.st ? g.pnl / g.st : 0;
    const old = s.weights[k] ?? 1;
    let nw = old;
    if (roi < -0.15) nw = clamp(old * 0.8, 0.3, 1.5);
    else if (roi > 0.05) nw = clamp(old * 1.1, 0.3, 1.5);
    if (Math.abs(nw - old) > 0.001) {
      s.weights[k] = +nw.toFixed(3);
      changes.push(
        `${segLabel(k)}: peso ${old.toFixed(2)} → ${nw.toFixed(2)} (ROI ${pct(roi)} em ${g.n} apostas, ${g.w} green)`
      );
    }
  }

  // 2) Calibração global: o modelo está otimista ou pessimista?
  if (recent.length >= 10) {
    const exp = recent.reduce((a, p) => a + (Number(p.pModel) || 0.5), 0);
    const act = recent.filter((p) => p.status === 'GREEN').length;
    const gap = (act - exp) / recent.length;
    if (gap < -0.05) {
      const oe = s.minEdge;
      const op = s.minProb;
      s.minEdge = +clamp(s.minEdge + 0.005, 0.005, 0.05).toFixed(3);
      s.minProb = +clamp(s.minProb + 0.01, 0.3, 0.6).toFixed(2);
      lessons.push(
        `O modelo foi otimista: ${act} green contra ${exp.toFixed(1)} esperados em ${recent.length} apostas. Passa a ser mais exigente.`
      );
      changes.push(`EV mínimo ${pct(oe)} → ${pct(s.minEdge)} · Prob. mínima ${pct(op)} → ${pct(s.minProb)}`);
    } else if (gap > 0.05) {
      const oe = s.minEdge;
      s.minEdge = +clamp(s.minEdge - 0.005, 0.005, 0.05).toFixed(3);
      lessons.push(
        `O modelo foi pessimista: ${act} green contra ${exp.toFixed(1)} esperados. Pode aceitar um pouco mais de apostas.`
      );
      changes.push(`EV mínimo ${pct(oe)} → ${pct(s.minEdge)}`);
    } else {
      lessons.push(`Calibração equilibrada: ${act} green contra ${exp.toFixed(1)} esperados em ${recent.length} apostas.`);
    }
  } else {
    lessons.push(
      `Ainda só há ${recent.length} apostas resolvidas nos últimos 30 dias (mínimo 10 para recalibrar). O agente continua a recolher dados.`
    );
  }

  // 3) Gestão de banca: proteger em drawdown, crescer devagar em máximos
  const peak = Math.max(sim.bankStart, sim.bankCurrent, ...agent.journal.map((j) => Number(j.bank) || 0));
  const dd = peak > 0 ? (peak - sim.bankCurrent) / peak : 0;
  const oldStake = s.stakePct;
  if (dd > 0.15) {
    s.stakePct = +clamp(s.stakePct * 0.8, 0.005, 0.02).toFixed(4);
    lessons.push(`Drawdown de ${(dd * 100).toFixed(1)}% desde o máximo da banca. Stake reduzida para proteger capital.`);
  } else if (sim.bankCurrent >= peak && recent.length >= 10) {
    s.stakePct = +clamp(s.stakePct * 1.05, 0.005, 0.02).toFixed(4);
  }
  if (Math.abs(s.stakePct - oldStake) > 1e-6) {
    changes.push(`Stake por aposta ${(oldStake * 100).toFixed(2)}% → ${(s.stakePct * 100).toFixed(2)}% da banca`);
  }

  // 4) Resumo do dia
  const greens = settledNow.filter((x) => x.status === 'GREEN').length;
  const reds = settledNow.filter((x) => x.status === 'RED').length;
  const voids = settledNow.filter((x) => x.status === 'VOID').length;
  const pnl = +settledNow.reduce((a, x) => a + (Number(x.pnl) || 0), 0).toFixed(2);
  if (!settledNow.length) lessons.unshift('Nenhuma aposta simulada terminou desde a última verificação.');
  else
    lessons.unshift(
      `${settledNow.length} apostas resolvidas: ${greens} green, ${reds} red${voids ? `, ${voids} anuladas` : ''} (${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}€).`
    );
  if (!changes.length) changes.push('Sem alterações à estratégia hoje.');

  const entry = {
    date: day,
    at: now,
    settled: settledNow.length,
    greens,
    reds,
    voids,
    pnl,
    bank: sim.bankCurrent,
    lessons,
    changes,
  };
  if (agent.journal[0]?.date === day) {
    const prev = agent.journal[0];
    entry.settled += prev.settled;
    entry.greens += prev.greens;
    entry.reds += prev.reds;
    entry.voids += prev.voids;
    entry.pnl = +(entry.pnl + prev.pnl).toFixed(2);
    agent.journal[0] = entry;
  } else {
    agent.journal.unshift(entry);
  }
  agent.journal = agent.journal.slice(0, 120);
  agent.updatedAt = now;
  return entry;
}
