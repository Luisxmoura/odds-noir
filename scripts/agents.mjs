// Sistema Multi-Agente Prognostik: 5 agentes autónomos especializados, cada um com
// banca simulada própria (100€), estratégia, histórico de apostas e aprendizagem diária.
import { existsSync, readFileSync } from 'node:fs';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;

export const oddTier = (o) => (o < 1.5 ? 'fav' : o < 2.15 ? 'mid' : 'dog');
export const segKey = (p) => `${p.sport}|${p.market === 'totals' ? 'totals' : p.market === 'dc' ? 'dc' : p.market === 'dnb' ? 'dnb' : 'h2h'}|${oddTier(p.odd)}`;

const SPORT = { B: 'Basquetebol', F: 'Futebol', T: 'Ténis' };
const MKT = { h2h: 'Vencedor', totals: 'Totais', dc: 'Dupla Hipótese', dnb: 'Empate Anula' };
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
      stakePct: 0.08,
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
      stakePct: 0.07,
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
    role: 'Foco exclusivo em ligas europeias de futebol (1X2, Dupla Hipótese 1X/X2, DNB e Mais/Menos golos).',
    baseStrategy: {
      minProb: 0.38,
      minEdge: 0.005,
      minOdd: 1.4,
      maxOdd: 3.2,
      stakePct: 0.07,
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
      stakePct: 0.07,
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
      stakePct: 0.055,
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
    learning: {
      highFund: { n: 0, w: 0, pnl: 0 },
      lowFund: { n: 0, w: 0, pnl: 0 },
      totalUpdates: 0,
      lastLearnedAt: null,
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
      const prevStake = Number(prev.strategy?.stakePct);
      // Migrar automaticamente a escala antiga (1%–2%) para gestão 5€–10€ sem perder bancas nem histórico
      const migratedStake = Number.isFinite(prevStake) && prevStake >= 0.035 ? prevStake : profile.baseStrategy.stakePct;
      const baseLearning = createAgentEntry(profile).learning;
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
          stakePct: migratedStake,
          sports: [...profile.baseStrategy.sports],
          mode: profile.baseStrategy.mode,
          weights: { ...(prev.strategy?.weights || {}) },
        },
        learning: {
          ...baseLearning,
          ...(prev.learning || {}),
          highFund: { ...baseLearning.highFund, ...(prev.learning?.highFund || {}) },
          lowFund: { ...baseLearning.lowFund, ...(prev.learning?.lowFund || {}) },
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

function parseWinRate(rec) {
  if (!rec || typeof rec !== 'string') return null;
  const parts = rec.split('-').map((x) => Number(x.trim())).filter((x) => Number.isFinite(x));
  if (parts.length < 2) return null;
  const tot = parts.reduce((a, b) => a + b, 0);
  if (tot < 2) return null;
  const w = parts[0];
  const d = parts.length === 3 ? parts[1] : 0;
  return (w + 0.4 * d) / tot;
}

/**
 * Avalia os 6 pilares fundamentais (Forma, Ataque/Eficiência, Defesa,
 * Fator Casa/Fora, Classificação e Impacto Real do Boletim Médico) e
 * calcula o ajuste de probabilidade/EV + Score Fundamental (0–100).
 */
export function computeContextAdjustment(candidate, ctx) {
  if (!ctx) {
    return {
      pAdj: candidate.pModel,
      evAdj: candidate.ev,
      delta: 0,
      fundScore: 50,
      formNote: null,
      backedForm: null,
      backedInjScore: 0,
      scouting: null,
    };
  }
  const h = ctx.home || {};
  const a = ctx.away || {};
  const hs = h.stats || {};
  const as = a.stats || {};
  const sp = candidate.sport;
  const side = candidate.side;
  const dir = (side === 'home' || side === 'dc1x' || side === '1x') ? 1 : (side === 'away' || side === 'dcx2' || side === 'x2') ? -1 : 0;
  const reasons = [];

  // 1) Forma recente (últimos 5 jogos)
  const hfStr = extractFormStr(h);
  const afStr = extractFormStr(a);
  const fh = formScoreOf(hfStr);
  const fa = formScoreOf(afStr);
  let formDelta = 0;
  let backedForm = null;
  if (fh != null && fa != null && dir) {
    formDelta = clamp((fh - fa) * dir * 0.04, -0.032, 0.032);
    backedForm = dir === 1 ? fh : fa;
    if (Math.abs(formDelta) >= 0.008) {
      reasons.push(`Forma U5: ${ptForm(hfStr)} vs ${ptForm(afStr)}`);
    }
  }

  // 2) Ataque & Eficiência (remates à baliza, posse, FG%, 3P%)
  let offDelta = 0;
  if (sp === 'F') {
    const hSot = Number(hs.sotF), aSot = Number(as.sotF);
    const hSh = Number(hs.shotsF), aSh = Number(as.shotsF);
    const hPoss = Number(hs.poss), aPoss = Number(as.poss);
    const hF = Number(h.avgF), aF = Number(a.avgF);
    const hA = Number(h.avgA), aA = Number(a.avgA);
    if (candidate.market === 'totals' && candidate.line != null) {
      let totSig = 0;
      if (Number.isFinite(hF) && Number.isFinite(hA) && Number.isFinite(aF) && Number.isFinite(aA)) {
        const est = (hF + hA + aF + aA) / 2;
        totSig += clamp((est - Number(candidate.line)) / 2.8, -1, 1) * 0.025;
      }
      if (Number.isFinite(hSot) && Number.isFinite(aSot)) {
        const sotSum = hSot + aSot;
        totSig += clamp((sotSum - 8.5) / 5.5, -1, 1) * 0.020;
        reasons.push(`Remates à baliza/j: ${(sotSum).toFixed(1)} (${hSot} + ${aSot})`);
      }
      offDelta = clamp(totSig * (side === 'over' ? 1 : -1), -0.035, 0.035);
    } else if (dir) {
      let s = 0;
      if (Number.isFinite(hSot) && Number.isFinite(aSot)) {
        s += clamp((hSot - aSot) / 5.0, -1, 1) * 0.022;
        reasons.push(`Remates à baliza: ${hSot} vs ${aSot}/j`);
      } else if (Number.isFinite(hSh) && Number.isFinite(aSh)) {
        s += clamp((hSh - aSh) / 10.0, -1, 1) * 0.015;
      }
      if (Number.isFinite(hPoss) && Number.isFinite(aPoss)) {
        s += clamp((hPoss - aPoss) / 28, -1, 1) * 0.010;
      }
      if (Number.isFinite(hF) && Number.isFinite(aF)) {
        s += clamp((hF - aF) / 2.8, -1, 1) * 0.014;
      }
      offDelta = clamp(s * dir, -0.035, 0.035);
    }
  } else if (sp === 'B') {
    const hFg = Number(hs.fgPct), aFg = Number(as.fgPct);
    const h3p = Number(hs.fg3Pct), a3p = Number(as.fg3Pct);
    const hPpg = Number(hs.ppg ?? h.avgF), aPpg = Number(as.ppg ?? a.avgF);
    const hOpp = Number(hs.oppg ?? h.avgA), aOpp = Number(as.oppg ?? a.avgA);
    if (candidate.market === 'totals' && candidate.line != null) {
      let totSig = 0;
      if (Number.isFinite(hPpg) && Number.isFinite(hOpp) && Number.isFinite(aPpg) && Number.isFinite(aOpp)) {
        const est = (hPpg + hOpp + aPpg + aOpp) / 2;
        totSig += clamp((est - Number(candidate.line)) / 24, -1, 1) * 0.026;
      }
      if (Number.isFinite(h3p) && Number.isFinite(a3p)) {
        const avg3 = (h3p + a3p) / 2;
        totSig += clamp((avg3 - 35.5) / 6, -1, 1) * 0.014;
        reasons.push(`Triplos 3P%: ${h3p}% vs ${a3p}%`);
      }
      offDelta = clamp(totSig * (side === 'over' ? 1 : -1), -0.035, 0.035);
    } else if (dir) {
      let s = 0;
      if (Number.isFinite(hFg) && Number.isFinite(aFg)) {
        s += clamp((hFg - aFg) / 9, -1, 1) * 0.018;
      }
      if (Number.isFinite(h3p) && Number.isFinite(a3p)) {
        s += clamp((h3p - a3p) / 8, -1, 1) * 0.016;
        reasons.push(`FG%/3P%: ${Number.isFinite(hFg) ? hFg + '%/' : ''}${h3p}% vs ${Number.isFinite(aFg) ? aFg + '%/' : ''}${a3p}%`);
      }
      if (Number.isFinite(hPpg) && Number.isFinite(aPpg)) {
        s += clamp((hPpg - aPpg) / 22, -1, 1) * 0.012;
      }
      if (Number.isFinite(Number(hs.ast)) && Number.isFinite(Number(as.ast)) && Number.isFinite(Number(hs.tov)) && Number.isFinite(Number(as.tov))) {
        s += clamp(((Number(hs.ast) - Number(hs.tov)) - (Number(as.ast) - Number(as.tov))) / 12, -1, 1) * 0.008;
      }
      offDelta = clamp(s * dir, -0.035, 0.035);
    }
  }

  // 3) Defesa (golos/pontos sofridos, remates concedidos, clean sheets, ressaltos/roubos)
  let defDelta = 0;
  if (dir) {
    if (sp === 'F') {
      let s = 0;
      const hA = Number(h.avgA), aA = Number(a.avgA);
      const hSotA = Number(hs.sotA), aSotA = Number(as.sotA);
      const hCs = Number(hs.csRate), aCs = Number(as.csRate);
      if (Number.isFinite(hA) && Number.isFinite(aA)) s += clamp((aA - hA) / 2.6, -1, 1) * 0.018;
      if (Number.isFinite(hSotA) && Number.isFinite(aSotA)) s += clamp((aSotA - hSotA) / 5.0, -1, 1) * 0.014;
      if (Number.isFinite(hCs) && Number.isFinite(aCs)) s += clamp((hCs - aCs) / 80, -1, 1) * 0.010;
      defDelta = clamp(s * dir, -0.035, 0.035);
      if (Math.abs(defDelta) >= 0.008 && Number.isFinite(hA) && Number.isFinite(aA)) {
        reasons.push(`Defesa (golos sofr./j): ${hA} vs ${aA}`);
      }
    } else if (sp === 'B') {
      let s = 0;
      const hOpp = Number(hs.oppg ?? h.avgA), aOpp = Number(as.oppg ?? a.avgA);
      if (Number.isFinite(hOpp) && Number.isFinite(aOpp)) {
        s += clamp((aOpp - hOpp) / 22, -1, 1) * 0.022;
        if (Math.abs(aOpp - hOpp) >= 4) reasons.push(`Defesa (pts sofr./j): ${hOpp} vs ${aOpp}`);
      }
      if (Number.isFinite(Number(hs.reb)) && Number.isFinite(Number(as.reb))) {
        s += clamp((Number(hs.reb) - Number(as.reb)) / 10, -1, 1) * 0.010;
      }
      if (Number.isFinite(Number(hs.stl)) && Number.isFinite(Number(as.stl))) {
        s += clamp(((Number(hs.stl) + (Number(hs.blk) || 0)) - (Number(as.stl) + (Number(as.blk) || 0))) / 5, -1, 1) * 0.008;
      }
      defDelta = clamp(s * dir, -0.035, 0.035);
    }
  }

  // 4) Fator Casa / Fora & Classificação
  let homeDelta = 0;
  if (dir) {
    const hWr = parseWinRate(h.splitRec);
    const aWr = parseWinRate(a.splitRec);
    if (hWr != null && aWr != null) {
      homeDelta += clamp((hWr - aWr) * 0.035, -0.020, 0.020) * dir;
      if (Math.abs(hWr - aWr) >= 0.25) reasons.push(`Fator casa/fora: ${h.splitRec} vs ${a.splitRec}`);
    }
    if (h.rank != null && a.rank != null) {
      homeDelta += clamp((a.rank - h.rank) / 28, -0.012, 0.012) * dir;
    }
    homeDelta = clamp(homeDelta, -0.025, 0.025);
  }

  // 5) Boletim Médico & Impacto Real de Lesões (Estrela vs Rotação vs Suplente)
  const hInj = Number(h.injuryImpact?.score) || (h.injuries || []).filter((x) => /out|suspended/i.test(x?.status || '')).length * 0.8;
  const aInj = Number(a.injuryImpact?.score) || (a.injuries || []).filter((x) => /out|suspended/i.test(x?.status || '')).length * 0.8;
  let injDelta = 0;
  let backedInjScore = 0;
  if (dir) {
    injDelta = clamp((aInj - hInj) * 0.013 * dir, -0.050, 0.050);
    backedInjScore = dir === 1 ? hInj : aInj;
    if (hInj + aInj >= 1.2) {
      reasons.push(`Médico: casa ${hInj.toFixed(1)} vs fora ${aInj.toFixed(1)} imp.`);
    }
  } else if (candidate.market === 'totals' && (hInj + aInj >= 3.5)) {
    injDelta = side === 'under' ? 0.015 : -0.015;
    reasons.push(`Baixas relevantes travam ritmo ofensivo`);
  }

  // 6) Confronto Direto (H2H) & Descanso / Fadiga (Back-to-Back NBA / Congestão Futebol)
  let h2hRestDelta = 0;
  if (ctx.h2h?.total >= 2 && dir) {
    const h2hDiff = (Number(ctx.h2h.homeWins) - Number(ctx.h2h.awayWins)) / Number(ctx.h2h.total);
    h2hRestDelta += clamp(h2hDiff * 0.018, -0.015, 0.015) * dir;
    if (Math.abs(h2hDiff) >= 0.4) {
      reasons.push(`H2H: ${ctx.h2h.homeWins}V-${ctx.h2h.draws || 0}E-${ctx.h2h.awayWins}D`);
    }
  }
  if (sp === 'B') {
    if (h.isB2B && !a.isB2B) {
      if (dir) h2hRestDelta += -0.024 * dir;
      else if (candidate.market === 'totals') h2hRestDelta += side === 'under' ? 0.010 : -0.010;
      reasons.push('⚡ Back-to-Back casa (fadiga)');
    } else if (a.isB2B && !h.isB2B) {
      if (dir) h2hRestDelta += 0.024 * dir;
      else if (candidate.market === 'totals') h2hRestDelta += side === 'under' ? 0.010 : -0.010;
      reasons.push('⚡ Back-to-Back fora (fadiga)');
    } else if (dir && h.restDays != null && a.restDays != null && Math.abs(h.restDays - a.restDays) >= 2) {
      h2hRestDelta += clamp((h.restDays - a.restDays) * 0.005, -0.012, 0.012) * dir;
    }
  } else if (sp === 'F' && dir) {
    if (h.isCongested && (a.restDays ?? 0) >= 6) {
      h2hRestDelta += -0.015 * dir;
      reasons.push(`⚡ Fadiga casa (${h.restDays}d vs ${a.restDays}d)`);
    } else if (a.isCongested && (h.restDays ?? 0) >= 6) {
      h2hRestDelta += 0.015 * dir;
      reasons.push(`⚡ Fadiga fora (${a.restDays}d vs ${h.restDays}d)`);
    }
  }
  h2hRestDelta = clamp(h2hRestDelta, -0.030, 0.030);

  const rawDelta = formDelta + offDelta + defDelta + homeDelta + injDelta + h2hRestDelta;
  const dirScale = candidate.market === 'dc' ? 0.72 : candidate.market === 'dnb' ? 0.88 : 1;
  const delta = clamp(rawDelta * dirScale, -0.10, 0.10);
  const pAdj = +clamp(Number(candidate.pModel) + delta, 0.04, 0.96).toFixed(4);
  const evAdj = +(pAdj * Number(candidate.odd) - 1).toFixed(4);
  const fundScore = Math.round(clamp(50 + clamp(rawDelta, -0.10, 0.10) * 420, 10, 95));

  const avgTxtH = h.avgF != null && h.avgA != null ? ` (${h.avgF}-${h.avgA})` : '';
  const avgTxtA = a.avgF != null && a.avgA != null ? ` (${a.avgF}-${a.avgA})` : '';
  const injurySummary = dir === 1
    ? (h.injuryImpact?.summary || null)
    : dir === -1
      ? (a.injuryImpact?.summary || null)
      : null;
  const formNote = reasons.length
    ? `${reasons.slice(0, 3).join(' · ')} · Fund. ${fundScore}/100 (${delta >= 0 ? '+' : ''}${(delta * 100).toFixed(1)}%)`
    : (hfStr || afStr)
      ? `Casa ${ptForm(hfStr) || '—'}${avgTxtH} vs Fora ${ptForm(afStr) || '—'}${avgTxtA} · Fund. ${fundScore}/100`
      : null;

  return {
    pAdj,
    evAdj,
    delta: +delta.toFixed(4),
    fundScore,
    formNote,
    backedForm,
    backedInjScore: +backedInjScore.toFixed(2),
    scouting: {
      fundScore,
      delta: +delta.toFixed(4),
      reasons: reasons.slice(0, 4),
      injurySummary,
      pillars: {
        form: +formDelta.toFixed(4),
        off: +offDelta.toFixed(4),
        def: +defDelta.toFixed(4),
        home: +homeDelta.toFixed(4),
        inj: +injDelta.toFixed(4),
        h2hRest: +h2hRestDelta.toFixed(4),
      },
    },
  };
}

/**
 * Gestão dinâmica de banca (5€–10€ em simples / 4€–8€ em combinadas para banca de 100€):
 * aumenta a stake quando há forte valor (+EV), fundamento alto e peso positivo no segmento,
 * e protege a banca automaticamente em drawdown.
 */
export function computeDynamicStake(agent, candidate, bank = 100, isCombo = false) {
  const b = Math.max(20, Number(bank) || 100);
  const basePct = Number(agent?.strategy?.stakePct) || (isCombo ? 0.055 : 0.07);
  const ev = Number(candidate?.ev) || 0;
  const edgeMult = ev >= 0.05 ? 1.25 : ev >= 0.025 ? 1.12 : ev >= 0 ? 1.0 : 0.85;
  const fs = Number(candidate?.fundScore ?? 55);
  const fundMult = fs >= 68 ? 1.2 : fs >= 58 ? 1.08 : fs < 48 ? 0.82 : 1.0;
  const w = clamp(Number(candidate?._w ?? 1), 0.55, 1.35);
  const peak = Math.max(
    Number(agent?.bankStart) || 100,
    b,
    ...(agent?.bankHistory || []).map((h) => Number(h.bank) || 0)
  );
  const dd = peak > 0 ? (peak - b) / peak : 0;
  const ddMult = dd > 0.2 ? 0.65 : dd > 0.12 ? 0.8 : 1.0;

  const minPct = isCombo ? 0.04 : 0.05;
  const maxPct = isCombo ? 0.08 : 0.10;
  const effPct = clamp(basePct * edgeMult * fundMult * Math.sqrt(w) * ddMult, minPct, maxPct);

  const minEur = Math.min(b * 0.10, b >= 50 ? (isCombo ? 4 : 5) : 2);
  const maxEur = Math.min(b * 0.12, Math.max(isCombo ? 8 : 10, b * maxPct));
  const rawEur = Math.round(b * effPct * 2) / 2;
  const stake = +clamp(rawEur, minEur, Math.max(minEur, maxEur)).toFixed(2);
  const tier = effPct >= (isCombo ? 0.068 : 0.085) ? 'alta' : effPct >= (isCombo ? 0.052 : 0.065) ? 'media' : 'moderada';
  const stakeReason = `Convicção ${tier} (${(effPct * 100).toFixed(1)}% banca · Fund. ${fs})`;
  return { stake, stakePctEff: +effPct.toFixed(4), tier, stakeReason };
}

/**
 * Seleciona apostas (simples ou combinadas) para um único agente,
 * avaliando os 6 pilares fundamentais (não apenas as odds!).
 */
export function selectAgentPicks(agent, candidates, existingPendingEvents = new Set(), now = Date.now(), contextMatches = {}) {
  const s = agent.strategy;
  const max72 = now + 72 * 36e5;
  const max96 = now + 96 * 36e5;

  const enriched = candidates.map((c) => {
    const ctx = contextMatches?.[c.eventId];
    const adj = computeContextAdjustment(c, ctx);
    return {
      ...c,
      pModel: adj.pAdj,
      ev: adj.evAdj,
      ctxDelta: adj.delta,
      fundScore: adj.fundScore,
      scouting: adj.scouting,
      formNote: adj.formNote,
      _backedForm: adj.backedForm,
      _backedInjScore: adj.backedInjScore,
      _hasCtx: Boolean(ctx),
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
    if (c._hasCtx) {
      if (agent.id === 'conservador') {
        if (c.fundScore < 52) return false;
        if (c._backedForm != null && c._backedForm < 0.25) return false;
        if (c._backedInjScore >= 3.2) return false;
      } else if (agent.id === 'futebol' || agent.id === 'basket') {
        if (c.fundScore < 48) return false;
        if (c._backedInjScore >= 4.2) return false;
      } else if (agent.id === 'combinadas') {
        if (c.fundScore < 50) return false;
        if (c._backedInjScore >= 3.5) return false;
      } else if (agent.id === 'valor') {
        if (c.fundScore < 42) return false;
      }
    }
    return true;
  };

  let pool = enriched.filter((c) => baseFilter(c, max72));
  if (pool.length === 0 && s.sports.includes('F') && s.sports.length === 1) {
    pool = enriched.filter((c) => baseFilter(c, max96));
  }

  const ranked = pool
    .map((c) => {
      const w = segWeight(agent, c);
      const fundBonus = (c.fundScore - 50) / 500;
      let score = (c.ev * 1.1 + fundBonus * 1.5 + c.pModel * 0.14) * w;
      if (agent.id === 'conservador') score = (c.pModel * 0.65 + c.ev * 0.45 + fundBonus * 1.4) * w;
      if (agent.id === 'valor') score = (c.ev * 1.7 + fundBonus * 1.1 + c.pModel * 0.08) * w;
      if (agent.id === 'futebol' || agent.id === 'basket') score = (c.ev * 1.0 + fundBonus * 1.8 + c.pModel * 0.18) * w;
      if (agent.id === 'combinadas') score = (c.pModel * 0.55 + c.ev * 0.6 + fundBonus * 1.3) * w;
      return { ...c, _w: w, _score: score };
    })
    .filter((c) => c._w >= 0.35)
    .sort((a, b) => b._score - a._score);

  const bank = Math.max(20, Number(agent.bankCurrent) || 100);
  const strip = ({ _w, _score, _backedForm, _backedInjScore, _hasCtx, ...rest }) => rest;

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
    if (uniqueLegs.length >= 2 && s.picksPerDay >= 1) {
      const legs = uniqueLegs.slice(0, 2);
      const comboEv = legs.reduce((a, l) => a * l.pModel, 1) * legs.reduce((a, l) => a * l.odd, 1) - 1;
      const comboFund = Math.round(legs.reduce((a, l) => a + (l.fundScore ?? 55), 0) / legs.length);
      const stk = computeDynamicStake(agent, { ev: comboEv, fundScore: comboFund, _w: (legs[0]._w + legs[1]._w) / 2 }, bank, true);
      tickets.push({
        id: `tk_${agent.id}_${now}_1`,
        agentId: agent.id,
        title: `Dupla ${agent.name}`,
        odd: +legs.reduce((a, l) => a * l.odd, 1).toFixed(2),
        pModel: +legs.reduce((a, l) => a * l.pModel, 1).toFixed(4),
        stake: stk.stake,
        stakeTier: stk.tier,
        stakeReason: stk.stakeReason,
        fundScore: comboFund,
        createdAt: now,
        status: 'PENDING',
        settledAt: null,
        pnl: 0,
        legs: legs.map((l) => ({ ...strip(l), status: 'PENDING', score: null })),
      });
    }
    if (uniqueLegs.length >= 5 && s.picksPerDay >= 2) {
      const legs = [uniqueLegs[2], uniqueLegs[3], uniqueLegs[4]];
      const comboEv = legs.reduce((a, l) => a * l.pModel, 1) * legs.reduce((a, l) => a * l.odd, 1) - 1;
      const comboFund = Math.round(legs.reduce((a, l) => a + (l.fundScore ?? 55), 0) / legs.length);
      const stk = computeDynamicStake(agent, { ev: comboEv, fundScore: comboFund, _w: legs.reduce((a, l) => a + l._w, 0) / legs.length }, bank * 0.85, true);
      tickets.push({
        id: `tk_${agent.id}_${now}_2`,
        agentId: agent.id,
        title: `Tripla ${agent.name}`,
        odd: +legs.reduce((a, l) => a * l.odd, 1).toFixed(2),
        pModel: +legs.reduce((a, l) => a * l.pModel, 1).toFixed(4),
        stake: stk.stake,
        stakeTier: stk.tier,
        stakeReason: stk.stakeReason,
        fundScore: comboFund,
        createdAt: now,
        status: 'PENDING',
        settledAt: null,
        pnl: 0,
        legs: legs.map((l) => ({ ...strip(l), status: 'PENDING', score: null })),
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
    const stk = computeDynamicStake(agent, c, bank, false);
    picks.push({
      id: `sim_${agent.id}_${now}_${Math.random().toString(36).slice(2, 6)}`,
      agentId: agent.id,
      ...strip(c),
      stake: stk.stake,
      stakeTier: stk.tier,
      stakeReason: stk.stakeReason,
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
    // CLV (Closing Line Value) por agente — mede se aposta antes da odd descer
    const clvItems = [];
    for (const x of myItems) {
      if (Array.isArray(x.legs)) {
        for (const l of x.legs) if (Number.isFinite(Number(l.clv))) clvItems.push(Number(l.clv));
      } else if (Number.isFinite(Number(x.clv))) clvItems.push(Number(x.clv));
    }
    const clvCount = clvItems.length;
    const clvAvg = clvCount ? +(clvItems.reduce((a, v) => a + v, 0) / clvCount).toFixed(4) : 0;
    const clvBeatRate = clvCount ? +(clvItems.filter((v) => v > 0).length / clvCount).toFixed(4) : 0;
    agent.stats = { greens, reds, voids, pending, staked, pnl, roi, winRate, clvAvg, clvCount, clvBeatRate };

    // Aprendizagem diária ativa (online + últimos 30 dias)
    const s = agent.strategy;
    const isCombo = s.mode === 'combos';
    const recent = done.filter((x) => (x.settledAt || 0) > now - 30 * 864e5);
    const lessons = [];
    const changes = [];

    const mySettledNow = settledNow.filter(
      (x) => !x.legacy && (x.agentId || (x.legs ? 'combinadas' : 'valor')) === agent.id
    );

    // 1) Aprendizagem imediata a cada aposta fechada (não espera por 15 jogos!)
    for (const p of mySettledNow) {
      if (p.legs || (p.status !== 'GREEN' && p.status !== 'RED')) continue;
      const k = segKey(p);
      const old = Number(s.weights[k] ?? 1);
      const nw = +clamp(old + (p.status === 'GREEN' ? 0.04 : -0.05), 0.40, 1.55).toFixed(3);
      if (Math.abs(nw - old) > 0.001) {
        s.weights[k] = nw;
        changes.push(`${segLabel(k)}: peso ${old.toFixed(2)} → ${nw.toFixed(2)} ${nw > old ? '↑' : '↓'} (${p.status})`);
      }
    }

    // 2) Reforço por ROI do segmento nos últimos 30 dias (a partir de 4 apostas)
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
      if (g.n < 4) continue;
      const segRoi = g.st > 0 ? g.pnl / g.st : 0;
      const old = Number(s.weights[k] ?? 1);
      let nw = old;
      if (segRoi < -0.10) nw = clamp(old * 0.90, 0.40, 1.55);
      else if (segRoi > 0.08) nw = clamp(old * 1.06, 0.40, 1.55);
      if (Math.abs(nw - old) > 0.005) {
        s.weights[k] = +nw.toFixed(3);
        changes.push(`${segLabel(k)}: ajuste ROI (${pct(segRoi)} em ${g.n}j) → peso ${nw.toFixed(2)}`);
      }
    }

    // 3) Calibração global do agente (a partir de 4 apostas)
    if (recent.length >= 4) {
      const exp = recent.reduce((a, p) => a + (Number(p.pModel) || 0.5), 0);
      const act = recent.filter((p) => p.status === 'GREEN').length;
      const gap = (act - exp) / recent.length;
      if (gap < -0.07) {
        const oe = s.minEdge;
        const op = s.minProb;
        s.minEdge = +clamp(s.minEdge + 0.003, -0.02, 0.06).toFixed(3);
        s.minProb = +clamp(s.minProb + 0.01, 0.3, 0.72).toFixed(2);
        lessons.push(`Calibração: ${act}G vs ${exp.toFixed(1)} esperados em ${recent.length} apostas — filtro reforçado.`);
        changes.push(`EV mín. ${pct(oe)} → ${pct(s.minEdge)} · Prob. mín. ${pct(op)} → ${pct(s.minProb)}`);
      } else if (gap > 0.07) {
        const oe = s.minEdge;
        s.minEdge = +clamp(s.minEdge - 0.003, -0.02, 0.06).toFixed(3);
        lessons.push(`Calibração: ${act}G vs ${exp.toFixed(1)} esperados em ${recent.length} apostas — desempenho acima do modelo.`);
        changes.push(`EV mín. ${pct(oe)} → ${pct(s.minEdge)}`);
      } else {
        lessons.push(`Calibração: ${act}G vs ${exp.toFixed(1)} esperados em ${recent.length} apostas (equilibrado).`);
      }
    } else {
      lessons.push(`${recent.length}/4 apostas resolvidas nos últimos 30 dias para recalibração global.`);
    }
    if (clvCount >= 2) {
      lessons.push(`CLV médio: ${clvAvg >= 0 ? '+' : ''}${(clvAvg * 100).toFixed(1)}% em ${clvCount} apostas (${Math.round(clvBeatRate * 100)}% acima do fecho).`);
    }

    // 4) Gestão dinâmica 5%–10%: protege em drawdown (>12%) e acelera em lucro consistente
    const peak = Math.max(
      agent.bankStart,
      agent.bankCurrent,
      ...agent.bankHistory.map((h) => Number(h.bank) || 0)
    );
    const dd = peak > 0 ? (peak - agent.bankCurrent) / peak : 0;
    const minSp = isCombo ? 0.035 : 0.045;
    const maxSp = isCombo ? 0.08 : 0.10;
    const oldStake = s.stakePct;
    if (dd > 0.12) {
      s.stakePct = +clamp(s.stakePct * 0.85, minSp, maxSp).toFixed(4);
      lessons.push(`Drawdown de ${(dd * 100).toFixed(1)}%: stake reduzida para proteger banca.`);
    } else if (agent.bankCurrent >= peak * 0.99 && roi > 0.04 && recent.length >= 3) {
      s.stakePct = +clamp(s.stakePct * 1.06, minSp, maxSp).toFixed(4);
      if (s.stakePct > oldStake) lessons.push(`Banca em lucro (+${(roi * 100).toFixed(1)}% ROI): stake aumentada para maximizar retorno.`);
    }
    if (Math.abs(s.stakePct - oldStake) > 1e-6) {
      changes.push(`Stake base ${(oldStake * 100).toFixed(1)}% → ${(s.stakePct * 100).toFixed(1)}%`);
    }

    // 5) Memória de aprendizagem por Fundamento (alto vs baixo)
    const highFund = { n: 0, w: 0, pnl: 0 };
    const lowFund = { n: 0, w: 0, pnl: 0 };
    for (const x of done) {
      const bucket = Number(x.fundScore ?? 55) >= 60 ? highFund : lowFund;
      bucket.n++;
      if (x.status === 'GREEN') bucket.w++;
      bucket.pnl = +(bucket.pnl + (Number(x.pnl) || 0)).toFixed(2);
    }
    agent.learning = {
      highFund,
      lowFund,
      totalUpdates: (agent.learning?.totalUpdates || 0) + (mySettledNow.length ? 1 : 0),
      lastLearnedAt: mySettledNow.length ? now : (agent.learning?.lastLearnedAt || null),
    };

    // 6) Resumo das apostas resolvidas nesta execução (sem apagar o histórico real do mesmo dia!)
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
      const isQuietLesson = (l) => /Sem apostas liquidadas/i.test(l);
      const isQuietChange = (c) => /^Estratégia mantida\.$/i.test(c);
      const mergedLessons = [...new Set([...lessons.filter((l) => !isQuietLesson(l)), ...(prev.lessons || []).filter((l) => !isQuietLesson(l))])];
      const mergedChanges = [...new Set([...changes.filter((c) => !isQuietChange(c)), ...(prev.changes || []).filter((c) => !isQuietChange(c))])];
      entry.lessons = mergedLessons.length ? mergedLessons.slice(0, 8) : ['Sem apostas liquidadas hoje ainda.'];
      entry.changes = mergedChanges.length ? mergedChanges.slice(0, 8) : ['Estratégia mantida.'];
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
