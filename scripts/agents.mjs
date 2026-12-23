// Sistema Multi-Agente Prognostik: 5 agentes autónomos especializados, cada um com
// banca simulada própria (100€), estratégia, histórico de apostas e aprendizagem diária.
import { existsSync, readFileSync } from 'node:fs';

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

export const AGENT_PROFILES = [
  {
    id: 'conservador',
    name: 'O Conservador',
    icon: '🛡️',
    color: '#38bdf8',
    role: 'Alta probabilidade e baixa variância em todos os desportos verificáveis.',
    baseStrategy: {
      minProb: 0.6,
      minEdge: -0.01,
      minOdd: 1.22,
      maxOdd: 1.75,
      stakePct: 0.015,
      picksPerDay: 3,
      sports: ['B', 'F', 'T'],
      mode: 'singles',
      weights: {},
    },
  },
  {
    id: 'valor',
    name: 'Caçador de Valor',
    icon: '💎',
    color: '#10b981',
    role: 'Apenas valor matemático (+EV) contra a Pinnacle e consenso de mercado.',
    baseStrategy: {
      minProb: 0.34,
      minEdge: 0.012,
      minOdd: 1.45,
      maxOdd: 3.6,
      stakePct: 0.012,
      picksPerDay: 4,
      sports: ['B', 'F', 'T'],
      mode: 'singles',
      weights: {},
    },
  },
  {
    id: 'futebol',
    name: 'Especialista Futebol',
    icon: '⚽',
    color: '#22c55e',
    role: 'Foco exclusivo em ligas europeias de futebol (1X2 e Mais/Menos golos).',
    baseStrategy: {
      minProb: 0.38,
      minEdge: 0.005,
      minOdd: 1.4,
      maxOdd: 3.2,
      stakePct: 0.012,
      picksPerDay: 3,
      sports: ['F'],
      mode: 'singles',
      weights: {},
    },
  },
  {
    id: 'basket',
    name: 'Especialista Basket',
    icon: '🏀',
    color: '#f97316',
    role: 'Foco exclusivo em NBA e EuroLeague (Vencedor e Totais de pontos).',
    baseStrategy: {
      minProb: 0.44,
      minEdge: 0.003,
      minOdd: 1.35,
      maxOdd: 2.85,
      stakePct: 0.012,
      picksPerDay: 3,
      sports: ['B'],
      mode: 'singles',
      weights: {},
    },
  },
  {
    id: 'combinadas',
    name: 'Estrategista Combinadas',
    icon: '🎯',
    color: '#a855f7',
    role: 'Constrói 1–2 bilhetes combinados diários (duplas/triplas sem correlação).',
    baseStrategy: {
      minProb: 0.52,
      minEdge: -0.005,
      minOdd: 1.22,
      maxOdd: 2.15,
      stakePct: 0.01,
      picksPerDay: 2,
      sports: ['B', 'F', 'T'],
      mode: 'combos',
      weights: {},
    },
  },
];

function createAgentEntry(profile) {
  return {
    id: profile.id,
    name: profile.name,
    icon: profile.icon,
    color: profile.color,
    role: profile.role,
    bankStart: 100,
    bankCurrent: 100,
    stats: {
      greens: 0,
      reds: 0,
      voids: 0,
      pending: 0,
      staked: 0,
      pnl: 0,
      roi: 0,
      winRate: 0,
    },
    strategy: {
      ...profile.baseStrategy,
      sports: [...profile.baseStrategy.sports],
      weights: {},
    },
    bankHistory: [],
    journal: [],
  };
}

export function createEmptyAgentsState() {
  return {
    updatedAt: Date.now(),
    agents: AGENT_PROFILES.map(createAgentEntry),
  };
}

export function loadAgents(path) {
  const fresh = createEmptyAgentsState();
  if (!existsSync(path)) return fresh;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    const byId = new Map(Array.isArray(raw?.agents) ? raw.agents.map((a) => [a.id, a]) : []);
    const agents = AGENT_PROFILES.map((profile) => {
      const prev = byId.get(profile.id);
      if (!prev) return createAgentEntry(profile);
      return {
        ...createAgentEntry(profile),
        ...prev,
        id: profile.id,
        name: profile.name,
        icon: profile.icon,
        color: profile.color,
        role: profile.role,
        strategy: {
          ...profile.baseStrategy,
          ...(prev.strategy || {}),
          sports: [...profile.baseStrategy.sports],
          mode: profile.baseStrategy.mode,
          weights: { ...(prev.strategy?.weights || {}) },
        },
        stats: { ...createAgentEntry(profile).stats, ...(prev.stats || {}) },
        bankHistory: Array.isArray(prev.bankHistory) ? prev.bankHistory : [],
        journal: Array.isArray(prev.journal) ? prev.journal : [],
      };
    });
    return { updatedAt: raw?.updatedAt || Date.now(), agents };
  } catch {
    return fresh;
  }
}

export const segWeight = (agent, p) => agent?.strategy?.weights?.[segKey(p)] ?? 1;

// Ténis: só torneios oficiais com resultados verificáveis (sem ITF nem exibições).
export const isVerifiableCandidate = (c) =>
  c.refSource !== 'Power De-Vig' &&
  !(c.sport === 'T' && c.market === 'totals') &&
  (c.sport !== 'T' ||
    (/atp|wta|united cup|grand slam|davis|billie/i.test(c.league || '') &&
      !/exhibition|itf|utr/i.test(c.league || '')));

function extractFormStr(team) {
  if (!team) return '';
  if (typeof team.form === 'string' && team.form.trim()) return team.form.trim().toUpperCase().slice(-5);
  if (Array.isArray(team.recentGames) && team.recentGames.length) {
    return team.recentGames.map((g) => String(g?.res || '')[0] || '').join('').toUpperCase().slice(-5);
  }
  if (Array.isArray(team.last5) && team.last5.length) {
    return team.last5.map((x) => String(x || '').trim()[0] || '').filter((c) => /[WDL]/.test(c)).join('').toUpperCase().slice(-5);
  }
  return '';
}

function formScoreOf(formStr) {
  if (!formStr) return null;
  const arr = [...formStr].filter((c) => c === 'W' || c === 'D' || c === 'L');
  if (!arr.length) return null;
  const pts = arr.reduce((s, c) => s + (c === 'W' ? 1 : c === 'D' ? 0.45 : 0), 0);
  return pts / arr.length;
}

const ptForm = (f) => String(f || '').replaceAll('W', 'V').replaceAll('D', 'E').replaceAll('L', 'D');

/**
 * Ajusta probabilidade e EV de uma seleção com base nos últimos 5 resultados,
 * média de golos/pontos e lesões da ESPN / EuroLeague.
 */
export function computeContextAdjustment(candidate, ctx) {
  if (!ctx) {
    return { pAdj: candidate.pModel, evAdj: candidate.ev, delta: 0, formNote: null, backedForm: null };
  }
  const hfStr = extractFormStr(ctx.home);
  const afStr = extractFormStr(ctx.away);
  const fh = formScoreOf(hfStr);
  const fa = formScoreOf(afStr);
  let delta = 0;
  let backedForm = null;

  if (fh != null && fa != null) {
    const diff = fh - fa;
    if (candidate.side === 'home') {
      delta += clamp(diff * 0.04, -0.032, 0.032);
      backedForm = fh;
    } else if (candidate.side === 'away') {
      delta += clamp(-diff * 0.04, -0.032, 0.032);
      backedForm = fa;
    }
  }

  const hF = Number(ctx.home?.avgF);
  const hA = Number(ctx.home?.avgA);
  const aF = Number(ctx.away?.avgF);
  const aA = Number(ctx.away?.avgA);
  const hasAvgs = Number.isFinite(hF) && Number.isFinite(hA) && Number.isFinite(aF) && Number.isFinite(aA);
  if (hasAvgs) {
    if (candidate.market === 'totals' && candidate.line != null) {
      const estTot = (hF + hA + aF + aA) / 2;
      const denom = candidate.sport === 'B' ? 28 : 3.2;
      const dir = candidate.side === 'over' ? 1 : -1;
      delta += clamp(((estTot - Number(candidate.line)) / denom) * dir * 0.032, -0.032, 0.032);
    } else if (candidate.side === 'home' || candidate.side === 'away') {
      const netDiff = (hF - hA) - (aF - aA);
      const denom = candidate.sport === 'B' ? 22 : 4;
      const dir = candidate.side === 'home' ? 1 : -1;
      delta += clamp((netDiff / denom) * dir * 0.022, -0.022, 0.022);
    }
  }

  const hOut = (ctx.home?.injuries || []).filter((x) => /out/i.test(x?.status || '')).length;
  const aOut = (ctx.away?.injuries || []).filter((x) => /out/i.test(x?.status || '')).length;
  if (hOut + aOut > 0) {
    const netOut = aOut - hOut;
    if (candidate.side === 'home') delta += clamp(netOut * 0.012, -0.035, 0.035);
    else if (candidate.side === 'away') delta += clamp(-netOut * 0.012, -0.035, 0.035);
  }

  delta = clamp(delta, -0.06, 0.06);
  const pAdj = +clamp(Number(candidate.pModel) + delta, 0.04, 0.96).toFixed(4);
  const evAdj = +(pAdj * Number(candidate.odd) - 1).toFixed(4);

  const avgTxtH = hasAvgs ? ` (${hF}-${hA})` : '';
  const avgTxtA = hasAvgs ? ` (${aF}-${aA})` : '';
  const formNote = (hfStr || afStr)
    ? `Casa ${ptForm(hfStr) || '—'}${avgTxtH} vs Fora ${ptForm(afStr) || '—'}${avgTxtA} · ajuste ${delta >= 0 ? '+' : ''}${(delta * 100).toFixed(1)}%`
    : null;

  return { pAdj, evAdj, delta: +delta.toFixed(4), formNote, backedForm };
}

/**
 * Seleciona apostas (simples ou combinadas) para um único agente,
 * tendo em conta os últimos 5 resultados, médias e lesões das equipas.
 */
export function selectAgentPicks(agent, candidates, existingPendingEvents = new Set(), now = Date.now(), contextMatches = {}) {
  const s = agent.strategy;
  const max72 = now + 72 * 36e5;
  const max96 = now + 96 * 36e5;

  const enriched = candidates.map((c) => {
    const adj = computeContextAdjustment(c, contextMatches?.[c.eventId]);
    return {
      ...c,
      pModel: adj.pAdj,
      ev: adj.evAdj,
      ctxDelta: adj.delta,
      formNote: adj.formNote,
      _backedForm: adj.backedForm,
    };
  });

  const baseFilter = (c, horizon) => {
    const startMs = Date.parse(c.commenceTime);
    if (!Number.isFinite(startMs) || startMs > horizon || startMs < now + 20 * 60 * 1000) return false;
    if (!s.sports.includes(c.sport)) return false;
    if (!isVerifiableCandidate(c)) return false;
    if (c.odd < s.minOdd || c.odd > s.maxOdd) return false;
    if (c.pModel < s.minProb) return false;
    if (c.ev < s.minEdge) return false;
    if (existingPendingEvents.has(c.eventId)) return false;
    // O Conservador evita apoiar equipas em má série nos últimos 5 jogos
    if (agent.id === 'conservador' && c._backedForm != null && c._backedForm < 0.25) return false;
    return true;
  };

  let pool = enriched.filter((c) => baseFilter(c, max72));
  // Para o Especialista Futebol, alarga janela para 96h se não houver jogos nas próximas 72h.
  if (pool.length === 0 && s.sports.includes('F') && s.sports.length === 1) {
    pool = enriched.filter((c) => baseFilter(c, max96));
  }

  const ranked = pool
    .map((c) => {
      const w = segWeight(agent, c);
      let score = (c.ev * 1.4 + c.pModel * 0.12) * w;
      if (agent.id === 'conservador') score = (c.pModel * 0.8 + c.ev * 0.6) * w;
      if (agent.id === 'valor') score = (c.ev * 2.2 + c.pModel * 0.05) * w;
      return { ...c, _w: w, _score: score };
    })
    .filter((c) => c._w >= 0.35)
    .sort((a, b) => b._score - a._score);

  const bank = Math.max(20, Number(agent.bankCurrent) || 100);

  if (s.mode === 'combos') {
    const uniqueLegs = [];
    const seenEv = new Set();
    for (const c of ranked) {
      if (seenEv.has(c.eventId)) continue;
      seenEv.add(c.eventId);
      uniqueLegs.push(c);
      if (uniqueLegs.length >= 6) break;
    }
    const tickets = [];
    // Dupla conservadora com as 2 melhores seleções de jogos diferentes
    if (uniqueLegs.length >= 2 && s.picksPerDay >= 1) {
      const legs = uniqueLegs.slice(0, 2);
      const stake = +Math.max(0.5, Math.round(bank * s.stakePct * 2) / 2).toFixed(2);
      tickets.push({
        id: `tk_${agent.id}_${now}_1`,
        agentId: agent.id,
        title: `Dupla ${agent.name}`,
        odd: +legs.reduce((a, l) => a * l.odd, 1).toFixed(2),
        pModel: +legs.reduce((a, l) => a * l.pModel, 1).toFixed(4),
        stake,
        createdAt: now,
        status: 'PENDING',
        settledAt: null,
        pnl: 0,
        legs: legs.map(({ _w, _score, _backedForm, ...l }) => ({ ...l, status: 'PENDING', score: null })),
      });
    }
    // Tripla variada se houver pelo menos 5 jogos diferentes
    if (uniqueLegs.length >= 5 && s.picksPerDay >= 2) {
      const legs = [uniqueLegs[2], uniqueLegs[3], uniqueLegs[4]];
      const stake = +Math.max(0.5, Math.round(bank * s.stakePct * 0.7 * 2) / 2).toFixed(2);
      tickets.push({
        id: `tk_${agent.id}_${now}_2`,
        agentId: agent.id,
        title: `Tripla ${agent.name}`,
        odd: +legs.reduce((a, l) => a * l.odd, 1).toFixed(2),
        pModel: +legs.reduce((a, l) => a * l.pModel, 1).toFixed(4),
        stake,
        createdAt: now,
        status: 'PENDING',
        settledAt: null,
        pnl: 0,
        legs: legs.map(({ _w, _score, _backedForm, ...l }) => ({ ...l, status: 'PENDING', score: null })),
      });
    }
    return { picks: [], tickets };
  }

  const picks = [];
  const usedEvents = new Set();
  for (const c of ranked) {
    if (picks.length >= s.picksPerDay) break;
    if (usedEvents.has(c.eventId)) continue;
    usedEvents.add(c.eventId);
    const stake = +Math.max(0.5, Math.round(bank * s.stakePct * clamp(c._w, 0.5, 1.5) * 2) / 2).toFixed(2);
    const { _w, _score, _backedForm, ...clean } = c;
    picks.push({
      id: `sim_${agent.id}_${now}_${Math.random().toString(36).slice(2, 6)}`,
      agentId: agent.id,
      ...clean,
      stake,
      createdAt: now,
      status: 'PENDING',
      score: null,
      settledAt: null,
      pnl: 0,
    });
  }
  return { picks, tickets: [] };
}

/**
 * Revisão diária para todos os agentes: atualiza bancas próprias, estatísticas,
 * aprendizagem por segmento, calibração global, gestão de drawdown e diário.
 */
export function reviewAllAgents(agentsState, sim, settledNow = [], now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const allPicks = Array.isArray(sim?.picks) ? sim.picks : [];
  const allTickets = Array.isArray(sim?.tickets) ? sim.tickets : [];

  for (const agent of agentsState.agents) {
    const myItems = [
      ...allPicks.filter((p) => (p.agentId || (p.legacy ? null : 'valor')) === agent.id),
      ...allTickets.filter((t) => (t.agentId || (t.legacy ? null : 'combinadas')) === agent.id),
    ];
    const done = myItems.filter((x) => x.status === 'GREEN' || x.status === 'RED');
    const voids = myItems.filter((x) => x.status === 'VOID').length;
    const pending = myItems.filter((x) => x.status === 'PENDING').length;
    const greens = done.filter((x) => x.status === 'GREEN').length;
    const reds = done.length - greens;
    const staked = +done.reduce((a, x) => a + (Number(x.stake) || 0), 0).toFixed(2);
    const pnl = +done.reduce((a, x) => a + (Number(x.pnl) || 0), 0).toFixed(2);
    const roi = staked > 0 ? +(pnl / staked).toFixed(4) : 0;
    const winRate = done.length > 0 ? +(greens / done.length).toFixed(4) : 0;

    agent.bankCurrent = +(Number(agent.bankStart || 100) + pnl).toFixed(2);
    agent.stats = { greens, reds, voids, pending, staked, pnl, roi, winRate };

    // Aprendizagem dos últimos 30 dias
    const s = agent.strategy;
    const recent = done.filter((x) => (x.settledAt || 0) > now - 30 * 864e5);
    const lessons = [];
    const changes = [];

    // 1) Pesos por segmento (só para apostas simples)
    const seg = {};
    for (const p of recent) {
      if (p.legs) continue;
      const k = segKey(p);
      const g = (seg[k] ||= { n: 0, w: 0, pnl: 0, st: 0 });
      g.n++;
      if (p.status === 'GREEN') g.w++;
      g.pnl += Number(p.pnl) || 0;
      g.st += Number(p.stake) || 1;
    }
    for (const [k, g] of Object.entries(seg)) {
      if (g.n < 15) continue;
      const segRoi = g.st > 0 ? g.pnl / g.st : 0;
      const old = s.weights[k] ?? 1;
      let nw = old;
      if (segRoi < -0.12) nw = clamp(old * 0.82, 0.3, 1.5);
      else if (segRoi > 0.05) nw = clamp(old * 1.1, 0.3, 1.5);
      if (Math.abs(nw - old) > 0.005) {
        s.weights[k] = +nw.toFixed(3);
        changes.push(`${segLabel(k)}: peso ${old.toFixed(2)} → ${nw.toFixed(2)} (ROI ${pct(segRoi)} em ${g.n})`);
      }
    }

    // 2) Calibração global do agente
    if (recent.length >= 10) {
      const exp = recent.reduce((a, p) => a + (Number(p.pModel) || 0.5), 0);
      const act = recent.filter((p) => p.status === 'GREEN').length;
      const gap = (act - exp) / recent.length;
      if (gap < -0.05) {
        const oe = s.minEdge;
        const op = s.minProb;
        s.minEdge = +clamp(s.minEdge + 0.005, -0.02, 0.06).toFixed(3);
        s.minProb = +clamp(s.minProb + 0.01, 0.3, 0.72).toFixed(2);
        lessons.push(`Modelo otimista (${act}G vs ${exp.toFixed(1)} esperados em ${recent.length}): filtro reforçado.`);
        changes.push(`EV mín. ${pct(oe)} → ${pct(s.minEdge)} · Prob. mín. ${pct(op)} → ${pct(s.minProb)}`);
      } else if (gap > 0.05) {
        const oe = s.minEdge;
        s.minEdge = +clamp(s.minEdge - 0.004, -0.02, 0.06).toFixed(3);
        lessons.push(`Acima do esperado (${act}G vs ${exp.toFixed(1)} em ${recent.length}): pode ser ligeiramente menos restritivo.`);
        changes.push(`EV mín. ${pct(oe)} → ${pct(s.minEdge)}`);
      } else {
        lessons.push(`Calibração equilibrada (${act}G vs ${exp.toFixed(1)} esperados em ${recent.length}).`);
      }
    } else {
      lessons.push(`${recent.length}/10 apostas resolvidas nos últimos 30 dias para iniciar recalibração.`);
    }

    // 3) Proteção de banca em drawdown (>12%)
    const peak = Math.max(
      agent.bankStart,
      agent.bankCurrent,
      ...agent.bankHistory.map((h) => Number(h.bank) || 0)
    );
    const dd = peak > 0 ? (peak - agent.bankCurrent) / peak : 0;
    const oldStake = s.stakePct;
    if (dd > 0.12) {
      s.stakePct = +clamp(s.stakePct * 0.8, 0.005, 0.025).toFixed(4);
      lessons.push(`Drawdown de ${(dd * 100).toFixed(1)}%: stake reduzida para proteger banca.`);
    } else if (agent.bankCurrent >= peak && recent.length >= 10) {
      s.stakePct = +clamp(s.stakePct * 1.05, 0.005, 0.025).toFixed(4);
    }
    if (Math.abs(s.stakePct - oldStake) > 1e-6) {
      changes.push(`Stake ${(oldStake * 100).toFixed(2)}% → ${(s.stakePct * 100).toFixed(2)}%`);
    }

    // 4) Resumo das apostas resolvidas nesta execução
    const mySettledNow = settledNow.filter(
      (x) => (x.agentId || (x.legs ? 'combinadas' : 'valor')) === agent.id
    );
    const ng = mySettledNow.filter((x) => x.status === 'GREEN').length;
    const nr = mySettledNow.filter((x) => x.status === 'RED').length;
    const nv = mySettledNow.filter((x) => x.status === 'VOID').length;
    const npnl = +mySettledNow.reduce((a, x) => a + (Number(x.pnl) || 0), 0).toFixed(2);
    lessons.unshift(
      mySettledNow.length
        ? `${mySettledNow.length} resolvidas agora: ${ng}G / ${nr}R${nv ? ` / ${nv}V` : ''} (${npnl >= 0 ? '+' : ''}${npnl.toFixed(2)}€).`
        : 'Sem apostas liquidadas desde a última verificação.'
    );
    if (!changes.length) changes.push('Estratégia mantida.');

    const entry = {
      date: day,
      at: now,
      settled: mySettledNow.length,
      greens: ng,
      reds: nr,
      voids: nv,
      pnl: npnl,
      bank: agent.bankCurrent,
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
    agent.journal = agent.journal.slice(0, 60);

    const histEntry = { date: day, bank: agent.bankCurrent, greens, reds };
    if (agent.bankHistory[agent.bankHistory.length - 1]?.date === day) {
      agent.bankHistory[agent.bankHistory.length - 1] = histEntry;
    } else {
      agent.bankHistory.push(histEntry);
    }
    agent.bankHistory = agent.bankHistory.slice(-60);
  }

  agentsState.updatedAt = now;
  return agentsState;
}
