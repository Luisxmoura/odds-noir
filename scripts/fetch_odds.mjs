import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadAgent, runDailyReview, segWeight } from './agent.mjs';

// Modos:
//   node scripts/fetch_odds.mjs           -> manhã: fecha resultados pendentes, recolhe odds e cria apostas do dia
//   node scripts/fetch_odds.mjs --settle  -> fim do dia: verifica resultados, atualiza apostas e banca, agente aprende
const SETTLE_ONLY = process.argv.includes('--settle');

const API_BASE = 'https://api.the-odds-api.com/v4/sports';
const KAMBI_TENNIS_URL =
  'https://eu-offering-api.kambicdn.com/offering/v2018/ubse/listView/tennis.json?lang=en_GB&market=ZZ';

const BASKETBALL_LEAGUES = ['basketball_nba', 'basketball_euroleague'];
const PRIMARY_SOCCER_LEAGUES = ['soccer_portugal_primeira_liga', 'soccer_epl', 'soccer_spain_la_liga'];
const FALLBACK_SOCCER_LEAGUES = [
  'soccer_italy_serie_a',
  'soccer_germany_bundesliga',
  'soccer_france_ligue_one',
  'soccer_uefa_champs_league',
];

const ESPN_MAP = {
  basketball_nba: ['basketball/nba'],
  soccer_portugal_primeira_liga: ['soccer/por.1'],
  soccer_epl: ['soccer/eng.1'],
  soccer_spain_la_liga: ['soccer/esp.1'],
  soccer_italy_serie_a: ['soccer/ita.1'],
  soccer_germany_bundesliga: ['soccer/ger.1'],
  soccer_france_ligue_one: ['soccer/fra.1'],
  soccer_uefa_champs_league: ['soccer/uefa.champions'],
};

const BOOK_NAMES = {
  betclic_fr: 'Betclic',
  pinnacle: 'Pinnacle',
  unibet_fr: 'Unibet',
  onexbet: '1xBet',
  betsson: 'Betsson',
  williamhill: 'William Hill',
  winamax_fr: 'Winamax',
  marathonbet: 'Marathonbet',
};

const apiKey = (process.env.ODDS_API_KEY || '').trim();
function requireKey() {
  if (apiKey) return;
  console.error('Erro: A variável de ambiente ODDS_API_KEY não está definida.');
  process.exit(1);
}

const redact = (value) =>
  String(value ?? '')
    .replaceAll(apiKey, '[REDACTED]')
    .replace(/apiKey=[^&\s]+/gi, 'apiKey=[REDACTED]');

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const normName = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(fc|sc|cf|ac|cd|ud|afc|club|de|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

let requestsUsed = null;
let requestsRemaining = null;
let requestsLast = null;

function captureQuotaHeaders(headers) {
  const used = headers.get('x-requests-used');
  const remaining = headers.get('x-requests-remaining');
  const last = headers.get('x-requests-last');
  if (used !== null) requestsUsed = used;
  if (remaining !== null) requestsRemaining = remaining;
  if (last !== null) requestsLast = last;
}

async function apiGet(pathname, params = {}) {
  const search = new URLSearchParams({ ...params, apiKey });
  const res = await fetch(`${API_BASE}${pathname}?${search.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  captureQuotaHeaders(res.headers);
  if (!res.ok) throw new Error(`HTTP ${res.status} (${res.statusText || 'erro da API'})`);
  return res.json();
}

const isoWindow = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 19) + 'Z';

function writeJsonAtomic(path, data, indent = 2) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, indent) + '\n', 'utf8');
  renameSync(tmp, path);
}

// ---------- Modelo de calibração (aprende com GREEN/RED) ----------
function createEmptySim() {
  return {
    updatedAt: Date.now(),
    bankStart: 100,
    bankCurrent: 100,
    model: { version: 1, settledCount: 0, greens: 0, reds: 0, voids: 0, brierSum: 0, brierBaseSum: 0, slope: 1, buckets: {} },
    picks: [],
    tickets: [],
  };
}

function loadSim(simPath) {
  if (!existsSync(simPath)) return createEmptySim();
  try {
    const raw = JSON.parse(readFileSync(simPath, 'utf8'));
    const base = createEmptySim();
    return {
      ...base,
      ...raw,
      model: { ...base.model, ...(raw?.model || {}), buckets: { ...(raw?.model?.buckets || {}) } },
      picks: Array.isArray(raw?.picks) ? raw.picks : [],
      tickets: Array.isArray(raw?.tickets) ? raw.tickets : [],
    };
  } catch {
    return createEmptySim();
  }
}

const oddTier = (o) => (o < 1.5 ? 'fav' : o < 2.15 ? 'mid' : 'dog');
function bucketKeysFor(m) {
  const mk = m.market === 'totals' ? `${m.sport}_totals_${m.side}` : `${m.sport}_h2h`;
  return [`sp:${m.sport}`, `sm:${mk}`, `od:${oddTier(m.odd)}`];
}

function calibrateProb(model, pBase, meta) {
  const p0 = clamp(pBase, 0.03, 0.97);
  if (!(model?.settledCount >= 100)) return { p: p0, confAdj: 0 };
  const z = Math.log(p0 / (1 - p0));
  const slope = clamp(Number(model.slope) || 1, 0.7, 1.35);
  const bk = model.buckets || {};
  const [a, b, c] = bucketKeysFor(meta);
  const zCal = slope * z + 0.25 * (bk[a]?.bias || 0) + 0.5 * (bk[b]?.bias || 0) + 0.25 * (bk[c]?.bias || 0);
  const p = 1 / (1 + Math.exp(-zCal));
  const sm = bk[b];
  const roi = sm && sm.staked > 0 ? sm.pnl / sm.staked : 0;
  return { p, confAdj: Math.round(clamp((p - p0) * 120 + roi * 15, -12, 12)) };
}

function learnFromSettledPick(model, pick) {
  if (pick.status === 'VOID') {
    model.voids = (model.voids || 0) + 1;
    return;
  }
  if (pick.status !== 'GREEN' && pick.status !== 'RED') return;
  const y = pick.status === 'GREEN' ? 1 : 0;
  const pBase = clamp(Number(pick.pBase) || 0.5, 0.03, 0.97);
  const pModel = clamp(Number(pick.pModel) || pBase, 0.03, 0.97);
  model.settledCount = (model.settledCount || 0) + 1;
  if (y) model.greens = (model.greens || 0) + 1;
  else model.reds = (model.reds || 0) + 1;
  model.brierBaseSum = +((model.brierBaseSum || 0) + (pBase - y) ** 2).toFixed(6);
  model.brierSum = +((model.brierSum || 0) + (pModel - y) ** 2).toFixed(6);
  const z = Math.log(pBase / (1 - pBase));
  const sl = clamp(Number(model.slope) || 1, 0.7, 1.35);
  const pHat = 1 / (1 + Math.exp(-sl * z));
  const eta = 0.08 / Math.sqrt(1 + model.settledCount / 10);
  model.slope = +clamp(sl - eta * ((pHat - y) * z + 0.05 * (sl - 1)), 0.7, 1.35).toFixed(4);
  for (const key of bucketKeysFor(pick)) {
    const b = model.buckets[key] || { n: 0, w: 0, e: 0, pnl: 0, staked: 0, bias: 0 };
    b.n += 1;
    b.w += y;
    b.e = +(b.e + pBase).toFixed(4);
    b.pnl = +(b.pnl + (Number(pick.pnl) || 0)).toFixed(2);
    b.staked = +(b.staked + (Number(pick.stake) || 1)).toFixed(2);
    const pm = clamp(b.e / b.n, 0.08, 0.92);
    b.bias = +clamp((b.w - b.e) / (b.n * pm * (1 - pm) + 1.6), -0.45, 0.45).toFixed(4);
    model.buckets[key] = b;
  }
}

// ---------- Verificação de resultados ----------
export function gradeOutcome(leg, hs, as) {
  // ténis: só temos o vencedor, não o total de jogos
  if (leg.sport === 'T' && leg.market === 'totals') return 'VOID';
  if (!Number.isFinite(hs) || !Number.isFinite(as)) return null;
  if (leg.market === 'h2h') {
    if (leg.side === 'draw') return hs === as ? 'GREEN' : 'RED';
    if (hs === as) return leg.threeWay ? 'RED' : 'VOID';
    if (leg.side === 'home') return hs > as ? 'GREEN' : 'RED';
    if (leg.side === 'away') return as > hs ? 'GREEN' : 'RED';
  }
  if (leg.market === 'totals') {
    const total = hs + as;
    const line = Number(leg.line);
    if (!Number.isFinite(line)) return null;
    if (total === line) return 'VOID';
    if (leg.side === 'over') return total > line ? 'GREEN' : 'RED';
    if (leg.side === 'under') return total < line ? 'GREEN' : 'RED';
  }
  return null;
}

export function namesMatch(a, b, tennis = false) {
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const A = na.split(' '), B = nb.split(' ');
  if (tennis) return A.at(-1) === B.at(-1) && A[0][0] === B[0][0];
  const [s, l] = A.length < B.length ? [A, B] : [B, A];
  return s.join('').length > 3 && s.every((w) => l.includes(w));
  
  
  
  
}

async function fetchEspnScores(espnPath, yyyymmdd) {
  try {
    const res = await fetch(
      `https://site.api.espn.com/apis/site/v2/sports/${espnPath}/scoreboard?dates=${yyyymmdd}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const out = [];
    for (const ev of data?.events || []) {
      const comps = [...(ev?.competitions || []), ...(ev?.groupings || []).flatMap((g) => g?.competitions || [])];
      for (const comp of comps) {
        if (!comp?.status?.type?.completed) continue;
        const cs = comp?.competitors || [];
        if (cs.length !== 2) continue;
        const home = cs.find((c) => c.homeAway === 'home') || cs[0];
        const away = cs.find((c) => c.homeAway === 'away') || cs[1];
        const nameOf = (c) => c?.team?.displayName || c?.athlete?.displayName || c?.athlete?.fullName || '';
        const scoreOf = (c) => {
          const n = Number(c?.score);
          if (Number.isFinite(n) && c?.score !== '' && c?.score != null) return n;
          if (typeof c?.winner === 'boolean') return c.winner ? 1 : 0; // ténis: só interessa o vencedor
          return NaN;
        };
        const hName = nameOf(home);
        const aName = nameOf(away);
        const hs = scoreOf(home);
        const as = scoreOf(away);
        if (hName && aName && Number.isFinite(hs) && Number.isFinite(as)) {
          out.push({ date: Date.parse(comp.date || ev.date), home: hName, away: aName, homeScore: hs, awayScore: as, tennis: espnPath.startsWith('tennis') });
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function settlePendingSimulations(sim) {
  const cutoff = Date.now() - 150 * 60 * 1000; // jogo começou há pelo menos 2h30
  const staleVoidCutoff = Date.now() - 96 * 3600 * 1000;
  const items = [];
  for (const p of sim.picks) if (p.status === 'PENDING' && Date.parse(p.commenceTime) < cutoff) items.push(p);
  for (const tk of sim.tickets)
    if (tk.status === 'PENDING')
      for (const l of tk.legs || []) if (l.status === 'PENDING' && Date.parse(l.commenceTime) < cutoff) items.push(l);
  if (!items.length) return [];

  // 1) Placar final via ESPN (gratuito). Procura no dia UTC do jogo e no anterior (fusos dos EUA).
  const cache = new Map();
  for (const it of items) {
    const paths = ESPN_MAP[it.sportKey] || (it.sport === 'T' ? ['tennis/atp', 'tennis/wta'] : []);
    const t = Date.parse(it.commenceTime);
    const days = [t, t - 864e5].map((x) => new Date(x).toISOString().slice(0, 10).replace(/-/g, ''));
    outer: for (const p of paths) {
      for (const d of days) {
        const key = `${p}:${d}`;
        if (!cache.has(key)) cache.set(key, await fetchEspnScores(p, d));
        const hit = (cache.get(key) || []).find(
          (g) =>
            !(Math.abs(g.date - t) > 12 * 36e5) &&
            ((namesMatch(g.home, it.home, it.sport === 'T') && namesMatch(g.away, it.away, it.sport === 'T')) ||
              (namesMatch(g.home, it.away, it.sport === 'T') && namesMatch(g.away, it.home, it.sport === 'T')))
        );
        if (hit) {
          const swapped = !(namesMatch(hit.home, it.home, it.sport === 'T') && namesMatch(hit.away, it.away, it.sport === 'T'));
          it._res = {
            hs: swapped ? hit.awayScore : hit.homeScore,
            as: swapped ? hit.homeScore : hit.awayScore,
            tennis: hit.tennis,
          };
          break outer;
        }
      }
    }
  }

  // 2) Restantes ligas da The Odds API: endpoint /scores (custa créditos, só se necessário)
  const sports = SETTLE_ONLY ? [] : [...new Set(items.filter((x) => !x._res && x.sportKey && x.sportKey !== 'tennis_live').map((x) => x.sportKey))];
  const apiScores = new Map();
  for (const sk of sports) {
    try {
      const list = await apiGet(`/${encodeURIComponent(sk)}/scores`, { daysFrom: '3' });
      if (Array.isArray(list)) apiScores.set(sk, list);
    } catch (err) {
      console.warn(`[AVISO] Sem resultados da API para ${sk}: ${redact(err.message || err)}`);
    }
  }
  for (const it of items) {
    if (it._res) continue;
    const hit = (apiScores.get(it.sportKey) || []).find(
      (ev) =>
        ev?.completed &&
        Array.isArray(ev?.scores) &&
        (ev.id === it.eventId || (namesMatch(ev.home_team, it.home) && namesMatch(ev.away_team, it.away)))
    );
    if (hit) {
      const hs = Number(hit.scores.find((s) => s.name === hit.home_team)?.score);
      const as = Number(hit.scores.find((s) => s.name === hit.away_team)?.score);
      if (Number.isFinite(hs) && Number.isFinite(as)) it._res = { hs, as };
    }
  }

  const settled = [];
  const label = (r) => (r.tennis ? (r.hs > r.as ? 'Vitória do 1.º jogador' : 'Vitória do 2.º jogador') : `${r.hs} - ${r.as}`);

  for (const p of sim.picks) {
    if (p.status !== 'PENDING') continue;
    let res = null;
    if (p._res) {
      res = gradeOutcome(p, p._res.hs, p._res.as);
      if (res) p.score = label(p._res);
    } else if (Date.parse(p.commenceTime) < staleVoidCutoff) {
      res = 'VOID';
      p.score = 'Sem resultado oficial disponível (stake devolvida)';
    }
    delete p._res;
    if (!res) continue;
    p.status = res;
    p.settledAt = Date.now();
    p.pnl = res === 'GREEN' ? +(p.stake * (p.odd - 1)).toFixed(2) : res === 'RED' ? -p.stake : 0;
    sim.bankCurrent = +(sim.bankCurrent + p.pnl).toFixed(2);
    learnFromSettledPick(sim.model, p);
    settled.push(p);
  }

  for (const tk of sim.tickets) {
    if (tk.status !== 'PENDING') continue;
    for (const l of tk.legs || []) {
      if (l.status !== 'PENDING') continue;
      if (l._res) {
        const r = gradeOutcome(l, l._res.hs, l._res.as);
        if (r) {
          l.status = r;
          l.score = label(l._res);
        }
      } else if (Date.parse(l.commenceTime) < staleVoidCutoff) {
        l.status = 'VOID';
        l.score = 'Sem resultado oficial';
      }
      delete l._res;
    }
    const legs = tk.legs || [];
    if (legs.some((l) => l.status === 'RED')) {
      tk.status = 'RED';
      tk.pnl = -tk.stake;
    } else if (legs.length && legs.every((l) => l.status === 'GREEN' || l.status === 'VOID')) {
      const eo = legs.reduce((a, l) => a * (l.status === 'GREEN' ? l.odd : 1), 1);
      tk.status = eo > 1 ? 'GREEN' : 'VOID';
      tk.pnl = tk.status === 'GREEN' ? +(tk.stake * (eo - 1)).toFixed(2) : 0;
    } else continue;
    tk.settledAt = Date.now();
    sim.bankCurrent = +(sim.bankCurrent + tk.pnl).toFixed(2);
    settled.push(tk);
  }
  return settled;
}

// ---------- Seleções candidatas (melhor odd EU vs probabilidade sem margem) ----------
function powerDevig(prices) {
  const inv = prices.reduce((s, x) => s + 1 / x, 0);
  if (inv <= 1.0001) return prices.map((x) => 1 / x / inv);
  let lo = 0.5;
  let hi = 1.5;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (prices.reduce((a, x) => a + x ** -mid, 0) > 1) lo = mid;
    else hi = mid;
  }
  const k = (lo + hi) / 2;
  const tot = prices.reduce((a, x) => a + x ** -k, 0);
  return prices.map((x) => x ** -k / tot);
}

function extractCandidateLegs(events, model) {
  const out = [];
  const now = Date.now();
  for (const g of events) {
    const startMs = Date.parse(g.commence_time);
    if (!Number.isFinite(startMs) || startMs < now + 30 * 60 * 1000) continue;
    const sport = g.sport_key[0] === 's' ? 'F' : g.sport_key[0] === 'b' ? 'B' : 'T';
    for (const mk of ['h2h', 'totals']) {
      const books = (g.bookmakers || [])
        .map((b) => ({ k: b.key, t: b.title || BOOK_NAMES[b.key] || b.key, o: b.markets?.find((m) => m.key === mk)?.outcomes }))
        .filter((b) => Array.isArray(b.o) && b.o.length >= 2);
      if (!books.length) continue;
      const sig = (o) => o.map((q) => `${q.name}:${q.point ?? ''}`).sort().join('|');
      const cnt = {};
      for (const b of books) cnt[sig(b.o)] = (cnt[sig(b.o)] || 0) + 1;
      const topSig = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
      const lineBooks = books.filter((b) => sig(b.o) === topSig);
      const mine = lineBooks[0];
      let ref = lineBooks.filter((b) => b.k === 'pinnacle');
      const pin = ref.length > 0;
      if (!pin) ref = lineBooks;
      const solo = lineBooks.length === 1;
      const soloProbs = solo ? powerDevig(mine.o.map((x) => x.price)) : null;

      mine.o.forEach((o, idx) => {
        let bestPrice = o.price;
        let bestBook = mine.t;
        for (const b of lineBooks) {
          const q = b.o.find((x) => x.name === o.name);
          if (q && q.price > bestPrice) {
            bestPrice = q.price;
            bestBook = b.t;
          }
        }
        const pBase = solo
          ? soloProbs[idx]
          : ref.reduce((s, b) => {
              const q = b.o.find((x) => x.name === o.name);
              const inv = b.o.reduce((t, y) => t + 1 / y.price, 0);
              return s + (q && inv > 0 ? 1 / q.price / inv : 0);
            }, 0) / ref.length;
        if (!(pBase > 0) || !(bestPrice > 1.02)) return;

        let side = 'home';
        let line = null;
        let label;
        if (mk === 'h2h') {
          if (o.name === 'Draw') {
            side = 'draw';
            label = 'Empate';
          } else if (o.name === g.away_team) {
            side = 'away';
            label = `Vencedor ${g.away_team}`;
          } else label = `Vencedor ${g.home_team}`;
        } else {
          side = o.name === 'Over' ? 'over' : 'under';
          line = Number(o.point);
          const unit = sport === 'F' ? 'golos' : sport === 'B' ? 'pontos' : 'jogos';
          label = `${side === 'over' ? 'Mais de' : 'Menos de'} ${line} ${unit}`;
        }
        const cal = calibrateProb(model, pBase, { sport, market: mk, side, odd: bestPrice });
        const baseConf = pin ? 82 : solo ? 62 : Math.min(76, 44 + 4 * ref.length);
        out.push({
          key: `${g.id}:${mk}:${side}:${line ?? ''}`,
          eventId: String(g.id),
          sport,
          sportKey: g.sport_key,
          league: g.sport_title || g.sport_key,
          home: g.home_team,
          away: g.away_team,
          commenceTime: g.commence_time,
          threeWay: sport === 'F' && mk === 'h2h',
          market: mk,
          side,
          line,
          label,
          odd: +Number(bestPrice).toFixed(2),
          bookmaker: bestBook,
          refSource: pin ? 'Pinnacle' : solo ? 'Power De-Vig' : `Consenso ${ref.length} casas`,
          pBase: +pBase.toFixed(4),
          pModel: +cal.p.toFixed(4),
          ev: +(cal.p * bestPrice - 1).toFixed(4),
          conf: clamp(baseConf + cal.confAdj, 35, 95),
        });
      });
    }
  }
  return out;
}

// Ténis: só torneios com resultados verificáveis (ATP/WTA/United Cup). Exibições e ITF ficam de fora.
const tennisVerifiable = (c) => c.sport !== 'T' || (/atp|wta|united cup|grand slam|davis|billie/i.test(c.league) && !/exhibition|itf|utr/i.test(c.league));

function addDailySimulations(sim, agent, events) {
  const today = new Date().toISOString().slice(0, 10);
  if (sim.picks.some((p) => new Date(p.createdAt).toISOString().slice(0, 10) === today && !p.legacy)) {
    return { addedPicks: 0, addedTickets: 0, reason: 'As apostas de hoje já foram criadas.' };
  }
  const s = agent.strategy;
  const horizon = Date.now() + 48 * 3600 * 1000; // jogos até 48h -> resultados rápidos para aprender
  const pendingEvents = new Set(sim.picks.filter((p) => p.status === 'PENDING').map((p) => p.eventId));

  const pool = extractCandidateLegs(events, sim.model).filter(
    (c) =>
      Date.parse(c.commenceTime) <= horizon &&
      c.odd >= s.minOdd &&
      c.odd <= s.maxOdd &&
      c.pModel >= s.minProb &&
      c.ev > s.minEdge &&
      c.refSource !== 'Power De-Vig' &&
      !(c.sport === 'T' && c.market === 'totals') &&
      tennisVerifiable(c) &&
      !pendingEvents.has(c.eventId)
  );

  const chosen = [];
  for (const sp of ['B', 'F', 'T']) {
    const used = new Set();
    const ranked = pool
      .filter((c) => c.sport === sp)
      .map((c) => ({ ...c, w: segWeight(agent, c), score: (c.ev + 0.1 * c.pModel) * segWeight(agent, c) }))
      .filter((c) => c.w >= 0.35)
      .sort((a, b) => b.score - a.score);
    for (const c of ranked) {
      if (used.size >= s.picksPerSport) break;
      if (used.has(c.eventId)) continue;
      used.add(c.eventId);
      chosen.push(c);
    }
  }

  const now = Date.now();
  for (const c of chosen) {
    const stake = +Math.max(0.5, Math.round(sim.bankCurrent * s.stakePct * clamp(c.w, 0.5, 1.5) * 2) / 2).toFixed(2);
    const { w, score, ...clean } = c;
    sim.picks.unshift({
      id: `sim_${now}_${Math.random().toString(36).slice(2, 7)}`,
      ...clean,
      stake,
      createdAt: now,
      status: 'PENDING',
      score: null,
      settledAt: null,
      pnl: 0,
    });
  }

  // Uma dupla do agente com as 2 seleções de maior probabilidade de jogos diferentes
  let addedTickets = 0;
  const duo = [...chosen].sort((a, b) => b.pModel - a.pModel).slice(0, 2);
  if (duo.length === 2 && duo[0].eventId !== duo[1].eventId) {
    const odd = +(duo[0].odd * duo[1].odd).toFixed(2);
    sim.tickets.unshift({
      id: `tk_${now}`,
      title: 'Dupla do Agente',
      odd,
      pModel: +(duo[0].pModel * duo[1].pModel).toFixed(4),
      stake: +Math.max(0.5, Math.round(sim.bankCurrent * s.stakePct)).toFixed(2),
      createdAt: now,
      status: 'PENDING',
      settledAt: null,
      pnl: 0,
      legs: duo.map(({ w, score, ...l }) => ({ ...l, status: 'PENDING', score: null })),
    });
    addedTickets = 1;
  }
  sim.picks = sim.picks.slice(0, 400);
  sim.tickets = sim.tickets.slice(0, 120);
  return { addedPicks: chosen.length, addedTickets };
}

// ---------- Ténis complementar (Unibet/Kambi) ----------
async function fetchKambiTennisFallback() {
  try {
    const res = await fetch(KAMBI_TENNIS_URL, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const minStart = Date.now() + 20 * 60 * 1000;
    const tier = (names) => {
      const j = names.join(' ').toLowerCase();
      if (/atp|wta|grand slam|united cup|davis cup|billie jean/.test(j)) return 0;
      if (/exhibition|six kings|challenger/.test(j)) return 1;
      if (/itf/.test(j)) return 2;
      return 3;
    };
    const parsed = [];
    for (const item of data?.events || []) {
      const ev = item?.event;
      if (!ev?.homeName || !ev?.awayName || !ev?.start) continue;
      const startMs = Date.parse(ev.start);
      if (!Number.isFinite(startMs) || startMs < minStart) continue;
      const names = (ev.path || []).map((p) => p?.name).filter(Boolean);
      if (names.some((n) => /tournament bets/i.test(n))) continue;
      const offer = (item.betOffers || []).find(
        (b) => b?.outcomes?.length === 2 && (b.betOfferType?.name === 'Match' || /match/i.test(b.criterion?.label || ''))
      );
      if (!offer) continue;
      const oh = offer.outcomes.find((o) => o.type === 'OT_ONE') || offer.outcomes[0];
      const oa = offer.outcomes.find((o) => o.type === 'OT_TWO') || offer.outcomes[1];
      const ph = Number(oh?.odds) / 1000;
      const pa = Number(oa?.odds) / 1000;
      if (!(ph > 1.01) || !(pa > 1.01)) continue;
      parsed.push({
        tier: tier(names),
        startMs,
        event: {
          id: `kambi_${ev.id}`,
          sport_key: 'tennis_live',
          sport_title: names.slice(1).join(' · ') || ev.group || 'Ténis',
          commence_time: ev.start,
          home_team: String(ev.homeName),
          away_team: String(ev.awayName),
          bookmakers: [
            {
              key: 'unibet_fr',
              title: 'Unibet',
              markets: [{ key: 'h2h', outcomes: [{ name: String(ev.homeName), price: +ph.toFixed(2) }, { name: String(ev.awayName), price: +pa.toFixed(2) }] }],
            },
          ],
        },
      });
    }
    parsed.sort((a, b) => a.tier - b.tier || a.startMs - b.startMs);
    return parsed.slice(0, 24).map((x) => x.event);
  } catch (err) {
    console.warn(`[AVISO] Ténis complementar indisponível: ${redact(err.message || err)}`);
    return [];
  }
}

async function fetchOdds() {
  const sports = await apiGet('');
  if (!Array.isArray(sports)) throw new Error('Resposta inválida ao listar desportos.');
  const active = sports.filter((s) => s?.active && !s.has_outrights).map((s) => s.key);
  const bball = BASKETBALL_LEAGUES.filter((k) => active.includes(k));
  const soccer = PRIMARY_SOCCER_LEAGUES.filter((k) => active.includes(k));
  const tennis = active.filter((k) => k.startsWith('tennis_')).slice(0, 2);

  const events = [];
  let attempted = 0;
  let failed = 0;
  let soccerCount = 0;
  let tennisCount = 0;
  const pull = async (k, days) => {
    attempted++;
    try {
      const data = await apiGet(`/${encodeURIComponent(k)}/odds`, {
        regions: 'eu',
        markets: 'h2h,totals',
        oddsFormat: 'decimal',
        commenceTimeTo: isoWindow(days),
      });
      if (!Array.isArray(data)) throw new Error('Formato inesperado');
      events.push(...data);
      if (k.startsWith('soccer_')) soccerCount += data.length;
      if (k.startsWith('tennis_')) tennisCount += data.length;
      console.log(`[OK] ${k} (${days}d): ${data.length} jogos`);
    } catch (err) {
      failed++;
      console.warn(`[FALHA] ${k}: ${redact(err.message || err)}`);
    }
  };
  for (const k of bball) await pull(k, 7);
  for (const k of soccer) await pull(k, 14);
  if (soccerCount < 10)
    for (const k of FALLBACK_SOCCER_LEAGUES.filter((x) => active.includes(x))) {
      if (soccerCount >= 15) break;
      await pull(k, 14);
    }
  for (const k of tennis) await pull(k, 14);
  if (attempted > 0 && failed === attempted) throw new Error('Todas as competições falharam. odds.json anterior preservado.');
  if (tennisCount === 0) {
    const extra = await fetchKambiTennisFallback();
    events.push(...extra);
    console.log(`[OK] Ténis complementar (Unibet EU): ${extra.length} jogos`);
  }
  return events;
}

// Todas as seleções analisadas: é com estas que o modelo aprende. close = última odd vista antes do jogo.
function trackShadow(shadow, legs) {
  const seen = new Map(shadow.map((x) => [x.key, x]));
  const horizon = Date.now() + 48 * 36e5;
  for (const c of legs) {
    if (Date.parse(c.commenceTime) > horizon || (c.sport === 'T' && c.market === 'totals')) continue;
    const old = seen.get(c.key);
    if (old) { if (old.status === 'PENDING') old.close = c.odd; }
    else shadow.unshift({ ...c, close: c.odd, stake: 1, status: 'PENDING', createdAt: Date.now() });
  }
}

async function main() {
  requireKey();
  const root = (f) => fileURLToPath(new URL(`../${f}`, import.meta.url));
  const sim = loadSim(root('sim.json'));
  const agent = loadAgent(root('agent.json'));

  // Apostas antigas (antes do agente) ficam marcadas para não bloquearem as novas
  for (const p of sim.picks) if (!p.createdAt || p.createdAt < Date.parse('2026-12-23T13:30:00Z')) p.legacy = true;

  console.log(`Modo: ${SETTLE_ONLY ? 'FECHO DO DIA (resultados + banca + agente)' : 'MANHÃ (resultados + odds + novas apostas)'}`);
  // apostas reais liquidadas com um modelo descartável; a aprendizagem vem do registo completo
  const settled = await settlePendingSimulations({ ...sim, model: { buckets: {} }, get bankCurrent() { return sim.bankCurrent; }, set bankCurrent(v) { sim.bankCurrent = v; } });
  const shadow = existsSync(root('shadow.json')) ? JSON.parse(readFileSync(root('shadow.json'), 'utf8')) : [];
  await settlePendingSimulations({ picks: shadow, tickets: [], bankCurrent: 0, model: sim.model });
  console.log(`Resultados: ${settled.length} apostas resolvidas. Banca simulada: ${sim.bankCurrent.toFixed(2)}€`);
  for (const x of settled) console.log(`  ${x.status.padEnd(5)} ${(x.label || x.title || '').slice(0, 60)} (${x.pnl >= 0 ? '+' : ''}${(+x.pnl).toFixed(2)}€)`);

  const review = runDailyReview(agent, sim, settled);
  console.log('Agente — lições:');
  for (const l of review.lessons) console.log(`  • ${l}`);
  console.log('Agente — ajustes:');
  for (const c of review.changes) console.log(`  • ${c}`);

  if (!SETTLE_ONLY) {
    const events = await fetchOdds();
    const r = addDailySimulations(sim, agent, events);
    console.log(
      r.reason
        ? `Novas apostas: ${r.reason}`
        : `Novas apostas do agente: ${r.addedPicks} simples + ${r.addedTickets} dupla.`
    );
    const used = requestsUsed !== null ? Number(requestsUsed) : null;
    const rem = requestsRemaining !== null ? Number(requestsRemaining) : null;
    trackShadow(shadow, extractCandidateLegs(events, sim.model));
    writeJsonAtomic(root('odds.json'), {
      at: Date.now(),
      quota: {
        used: Number.isFinite(used) ? used : null,
        remaining: Number.isFinite(rem) ? rem : null,
        limit: Number.isFinite(used) && Number.isFinite(rem) ? used + rem : 500,
        lastCost: requestsLast !== null ? Number(requestsLast) : null,
      },
      events,
    }, 0);
    console.log(`Odds recolhidas: ${events.length} jogos.`);
  }

  sim.updatedAt = Date.now();
  writeJsonAtomic(root('sim.json'), sim);
  writeJsonAtomic(root('agent.json'), agent);
  writeJsonAtomic(root('shadow.json'), shadow.slice(0, 4000), 0);
  const done = shadow.filter((x) => x.status !== 'PENDING' && x.close);
  if (done.length) console.log(`CLV médio: ${((done.reduce((a, x) => a + x.odd / x.close - 1, 0) / done.length) * 100).toFixed(2)}% em ${done.length} seleções`);
  console.log(
    `Headers The Odds API — x-requests-used: ${requestsUsed ?? 'n/d'} | x-requests-remaining: ${requestsRemaining ?? 'n/d'}`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((err) => {
  console.error(`Erro: ${redact(err.message || err)}`);
  process.exit(1);
});
