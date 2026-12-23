import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API_BASE = 'https://api.the-odds-api.com/v4/sports';
const KAMBI_TENNIS_URL =
  'https://eu-offering-api.kambicdn.com/offering/v2018/ubse/listView/tennis.json?lang=en_GB&market=ZZ';

const BASKETBALL_LEAGUES = ['basketball_nba', 'basketball_euroleague'];
const PRIMARY_SOCCER_LEAGUES = [
  'soccer_portugal_primeira_liga',
  'soccer_epl',
  'soccer_spain_la_liga',
];
const FALLBACK_SOCCER_LEAGUES = [
  'soccer_italy_serie_a',
  'soccer_germany_bundesliga',
  'soccer_france_ligue_one',
  'soccer_uefa_champs_league',
];

const ESPN_MAP = {
  basketball_nba: 'basketball/nba',
  soccer_portugal_primeira_liga: 'soccer/por.1',
  soccer_epl: 'soccer/eng.1',
  soccer_spain_la_liga: 'soccer/esp.1',
  soccer_italy_serie_a: 'soccer/ita.1',
  soccer_germany_bundesliga: 'soccer/ger.1',
  soccer_france_ligue_one: 'soccer/fra.1',
  soccer_uefa_champs_league: 'soccer/uefa.champions',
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
if (!apiKey) {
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
    .replace(/\b(fc|sc|cf|ac|cd|ud|real|club|sporting|united|city)\b/g, ' ')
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
  const url = `${API_BASE}${pathname}?${search.toString()}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  captureQuotaHeaders(res.headers);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${res.statusText || 'erro da API'})`);
  }
  return res.json();
}

function isoWindow(days) {
  return new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 19) + 'Z';
}

// ---------- Modelo de Aprendizagem / Calibração Online ----------
function createEmptySim() {
  return {
    updatedAt: Date.now(),
    bankStart: 100,
    bankCurrent: 100,
    model: {
      version: 1,
      settledCount: 0,
      greens: 0,
      reds: 0,
      voids: 0,
      brierSum: 0,
      brierBaseSum: 0,
      slope: 1,
      buckets: {},
    },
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

function oddTier(odd) {
  return odd < 1.5 ? 'fav' : odd < 2.15 ? 'mid' : 'dog';
}

function bucketKeysFor(meta) {
  const mktKey =
    meta.market === 'totals' ? `${meta.sport}_totals_${meta.side}` : `${meta.sport}_h2h`;
  return [`sp:${meta.sport}`, `sm:${mktKey}`, `od:${oddTier(meta.odd)}`];
}

function calibrateProb(model, pBase, meta) {
  const p0 = clamp(pBase, 0.03, 0.97);
  if (!model || !model.settledCount) return { p: p0, delta: 0, confAdj: 0 };
  const z = Math.log(p0 / (1 - p0));
  const slope = clamp(Number(model.slope) || 1, 0.7, 1.35);
  const bk = model.buckets || {};
  const [kSp, kSm, kOd] = bucketKeysFor(meta);
  const bSp = Number(bk[kSp]?.bias) || 0;
  const bSm = Number(bk[kSm]?.bias) || 0;
  const bOd = Number(bk[kOd]?.bias) || 0;
  const zCal = slope * z + 0.25 * bSp + 0.5 * bSm + 0.25 * bOd;
  const pCal = 1 / (1 + Math.exp(-zCal));
  const delta = pCal - p0;
  const sm = bk[kSm];
  const roi = sm && sm.staked > 0 ? sm.pnl / sm.staked : 0;
  const confAdj = Math.round(clamp(delta * 120 + roi * 15, -12, 12));
  return { p: pCal, delta, confAdj };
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
  if (y === 1) model.greens = (model.greens || 0) + 1;
  else model.reds = (model.reds || 0) + 1;

  model.brierBaseSum = +((model.brierBaseSum || 0) + (pBase - y) ** 2).toFixed(6);
  model.brierSum = +((model.brierSum || 0) + (pModel - y) ** 2).toFixed(6);

  const z = Math.log(pBase / (1 - pBase));
  const curSlope = clamp(Number(model.slope) || 1, 0.7, 1.35);
  const pHat = 1 / (1 + Math.exp(-curSlope * z));
  const eta = 0.08 / Math.sqrt(1 + model.settledCount / 10);
  const grad = (pHat - y) * z + 0.05 * (curSlope - 1);
  model.slope = +clamp(curSlope - eta * grad, 0.7, 1.35).toFixed(4);

  if (!model.buckets) model.buckets = {};
  for (const key of bucketKeysFor(pick)) {
    const b = model.buckets[key] || { n: 0, w: 0, e: 0, pnl: 0, staked: 0, bias: 0 };
    b.n += 1;
    b.w += y;
    b.e = +(b.e + pBase).toFixed(4);
    b.pnl = +(b.pnl + (Number(pick.pnl) || 0)).toFixed(2);
    b.staked = +(b.staked + (Number(pick.stake) || 1)).toFixed(2);
    const pMean = clamp(b.e / b.n, 0.08, 0.92);
    const variance = pMean * (1 - pMean);
    b.bias = +clamp((b.w - b.e) / (b.n * variance + 1.6), -0.45, 0.45).toFixed(4);
    model.buckets[key] = b;
  }
}

// ---------- Liquidação Automática (GREEN / RED) ----------
function gradeOutcome(leg, homeScore, awayScore) {
  if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) return null;
  if (leg.market === 'h2h') {
    if (leg.side === 'draw') return homeScore === awayScore ? 'GREEN' : 'RED';
    if (homeScore === awayScore) return leg.threeWay ? 'RED' : 'VOID';
    if (leg.side === 'home') return homeScore > awayScore ? 'GREEN' : 'RED';
    if (leg.side === 'away') return awayScore > homeScore ? 'GREEN' : 'RED';
  }
  if (leg.market === 'totals') {
    const total = homeScore + awayScore;
    const line = Number(leg.line);
    if (!Number.isFinite(line)) return null;
    if (total === line) return 'VOID';
    if (leg.side === 'over') return total > line ? 'GREEN' : 'RED';
    if (leg.side === 'under') return total < line ? 'GREEN' : 'RED';
  }
  return null;
}

function namesMatch(a, b) {
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const ta = na.split(' ').filter((w) => w.length > 2);
  const tb = nb.split(' ').filter((w) => w.length > 2);
  return ta.length > 0 && ta.some((w) => tb.includes(w));
}

async function fetchEspnScores(espnPath, yyyymmdd) {
  try {
    const url = `https://site.api.espn.com/apis/site/v2/sports/${espnPath}/scoreboard?dates=${yyyymmdd}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const data = await res.json();
    const out = [];
    for (const ev of data?.events || []) {
      for (const comp of ev?.competitions || []) {
        if (!comp?.status?.type?.completed) continue;
        const competitors = comp?.competitors || [];
        if (competitors.length !== 2) continue;
        const home = competitors.find((c) => c.homeAway === 'home') || competitors[0];
        const away = competitors.find((c) => c.homeAway === 'away') || competitors[1];
        const hName = home?.team?.displayName || home?.athlete?.displayName || '';
        const aName = away?.team?.displayName || away?.athlete?.displayName || '';
        const hScore = Number(home?.score);
        const aScore = Number(away?.score);
        if (hName && aName && Number.isFinite(hScore) && Number.isFinite(aScore)) {
          out.push({
            home: hName,
            away: aName,
            homeScore: hScore,
            awayScore: aScore,
            time: Date.parse(comp.date || ev.date || ''),
          });
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function settlePendingSimulations(sim) {
  const cutoff = Date.now() - 105 * 60 * 1000;
  const staleVoidCutoff = Date.now() - 72 * 3600 * 1000;

  const pendingItems = [];
  for (const p of sim.picks) {
    if (p.status === 'PENDING' && Date.parse(p.commenceTime) < cutoff) {
      pendingItems.push(p);
    }
  }
  for (const tk of sim.tickets) {
    if (tk.status !== 'PENDING') continue;
    for (const leg of tk.legs || []) {
      if (leg.status === 'PENDING' && Date.parse(leg.commenceTime) < cutoff) {
        pendingItems.push(leg);
      }
    }
  }

  if (pendingItems.length === 0) return 0;

  // 1) Tentar ESPN scoreboard (0 créditos API)
  const espnCache = new Map();
  for (const item of pendingItems) {
    const paths = ESPN_MAP[item.sportKey]
      ? [ESPN_MAP[item.sportKey]]
      : item.sport === 'T'
        ? ['tennis/atp', 'tennis/wta']
        : [];
    if (!paths.length) continue;
    const dayStr = new Date(item.commenceTime).toISOString().slice(0, 10).replace(/-/g, '');
    for (const p of paths) {
      const cacheKey = `${p}:${dayStr}`;
      if (!espnCache.has(cacheKey)) {
        espnCache.set(cacheKey, await fetchEspnScores(p, dayStr));
      }
      const games = espnCache.get(cacheKey) || [];
      const hit = games.find(
        (g) =>
          (namesMatch(g.home, item.home) && namesMatch(g.away, item.away)) ||
          (namesMatch(g.home, item.away) && namesMatch(g.away, item.home))
      );
      if (hit) {
        const swapped = !namesMatch(hit.home, item.home) && namesMatch(hit.home, item.away);
        item._resolved = {
          homeScore: swapped ? hit.awayScore : hit.homeScore,
          awayScore: swapped ? hit.homeScore : hit.awayScore,
        };
        break;
      }
    }
  }

  // 2) Para os restantes de ligas The Odds API, usar /scores?daysFrom=3
  const unresolvedSports = [
    ...new Set(
      pendingItems
        .filter((x) => !x._resolved && x.sportKey && x.sportKey !== 'tennis_live')
        .map((x) => x.sportKey)
    ),
  ];

  const oddsApiScores = new Map();
  for (const sk of unresolvedSports) {
    try {
      const list = await apiGet(`/${encodeURIComponent(sk)}/scores`, { daysFrom: '3' });
      if (Array.isArray(list)) oddsApiScores.set(sk, list);
    } catch (err) {
      console.warn(`[AVISO] Sem scores da API para ${sk}: ${redact(err.message || err)}`);
    }
  }

  for (const item of pendingItems) {
    if (item._resolved) continue;
    const list = oddsApiScores.get(item.sportKey) || [];
    const hit = list.find(
      (ev) =>
        ev?.completed &&
        Array.isArray(ev?.scores) &&
        (ev.id === item.eventId ||
          (namesMatch(ev.home_team, item.home) && namesMatch(ev.away_team, item.away)))
    );
    if (hit) {
      const hs = Number(hit.scores.find((s) => s.name === hit.home_team)?.score);
      const as = Number(hit.scores.find((s) => s.name === hit.away_team)?.score);
      if (Number.isFinite(hs) && Number.isFinite(as)) {
        item._resolved = { homeScore: hs, awayScore: as };
      }
    }
  }

  let settledNow = 0;

  // Liquidar picks simples e treinar modelo
  for (const p of sim.picks) {
    if (p.status !== 'PENDING') continue;
    if (p._resolved) {
      const { homeScore, awayScore } = p._resolved;
      delete p._resolved;
      const res = gradeOutcome(p, homeScore, awayScore);
      if (res) {
        p.status = res;
        p.score = `${homeScore} - ${awayScore}`;
        p.settledAt = Date.now();
        p.pnl =
          res === 'GREEN'
            ? +(p.stake * (p.odd - 1)).toFixed(2)
            : res === 'RED'
              ? -p.stake
              : 0;
        sim.bankCurrent = +(sim.bankCurrent + p.pnl).toFixed(2);
        learnFromSettledPick(sim.model, p);
        settledNow += 1;
      }
    } else if (Date.parse(p.commenceTime) < staleVoidCutoff) {
      p.status = 'VOID';
      p.score = 'Sem resultado oficial (>72h)';
      p.settledAt = Date.now();
      p.pnl = 0;
      learnFromSettledPick(sim.model, p);
      settledNow += 1;
    }
  }

  // Corrigir campo score nos picks simples liquidados acima
  // (guardar score legível antes de apagar _resolved)
  for (const tk of sim.tickets) {
    if (tk.status !== 'PENDING') continue;
    for (const leg of tk.legs || []) {
      if (leg.status !== 'PENDING') continue;
      if (leg._resolved) {
        const { homeScore, awayScore } = leg._resolved;
        delete leg._resolved;
        const res = gradeOutcome(leg, homeScore, awayScore);
        if (res) {
          leg.status = res;
          leg.score = `${homeScore} - ${awayScore}`;
        }
      } else if (Date.parse(leg.commenceTime) < staleVoidCutoff) {
        leg.status = 'VOID';
        leg.score = 'Anulado (>72h)';
      }
    }
    const legs = tk.legs || [];
    if (legs.some((l) => l.status === 'RED')) {
      tk.status = 'RED';
      tk.pnl = -tk.stake;
      tk.settledAt = Date.now();
      sim.bankCurrent = +(sim.bankCurrent + tk.pnl).toFixed(2);
    } else if (legs.length > 0 && legs.every((l) => l.status === 'GREEN' || l.status === 'VOID')) {
      const effOdd = legs.reduce((acc, l) => acc * (l.status === 'GREEN' ? l.odd : 1), 1);
      tk.status = effOdd > 1 ? 'GREEN' : 'VOID';
      tk.pnl = tk.status === 'GREEN' ? +(tk.stake * (effOdd - 1)).toFixed(2) : 0;
      tk.settledAt = Date.now();
      sim.bankCurrent = +(sim.bankCurrent + tk.pnl).toFixed(2);
    }
  }

  return settledNow;
}

// ---------- Extração de Seleções & Geração de Novas Simulações ----------
function powerDevig(prices) {
  const inv = prices.reduce((s, x) => s + 1 / x, 0);
  if (inv <= 1.0001) return prices.map((x) => 1 / x / inv);
  let lo = 0.5;
  let hi = 1.5;
  for (let it = 0; it < 16; it++) {
    const mid = (lo + hi) / 2;
    const sum = prices.reduce((a, x) => a + x ** -mid, 0);
    if (sum > 1) lo = mid;
    else hi = mid;
  }
  const k = (lo + hi) / 2;
  const tot = prices.reduce((a, x) => a + x ** -k, 0);
  return prices.map((x) => x ** -k / tot);
}

function extractCandidateLegs(events, model) {
  const candidates = [];
  const now = Date.now();

  for (const g of events) {
    const startMs = Date.parse(g.commence_time);
    if (!Number.isFinite(startMs) || startMs < now + 15 * 60 * 1000) continue;
    const sport = g.sport_key[0] === 's' ? 'F' : g.sport_key[0] === 'b' ? 'B' : 'T';

    for (const mk of ['h2h', 'totals']) {
      const books = (g.bookmakers || [])
        .map((b) => ({
          k: b.key,
          t: b.title || BOOK_NAMES[b.key] || b.key,
          o: b.markets?.find((m) => m.key === mk)?.outcomes,
        }))
        .filter((b) => Array.isArray(b.o) && b.o.length >= 2);
      if (!books.length) continue;

      const sig = (o) => o.map((q) => `${q.name}:${q.point ?? ''}`).sort().join('|');
      const cnt = {};
      for (const b of books) {
        const s = sig(b.o);
        cnt[s] = (cnt[s] || 0) + 1;
      }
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
              const sumInv = b.o.reduce((t, y) => t + 1 / y.price, 0);
              return s + (q && sumInv > 0 ? 1 / q.price / sumInv : 0);
            }, 0) / ref.length;
        if (!(pBase > 0) || !(bestPrice > 1.02)) return;

        let side = 'home';
        let line = null;
        let label = '';
        if (mk === 'h2h') {
          if (o.name === 'Draw') {
            side = 'draw';
            label = 'Empate';
          } else if (o.name === g.away_team) {
            side = 'away';
            label = `Vencedor ${g.away_team}`;
          } else {
            side = 'home';
            label = `Vencedor ${g.home_team}`;
          }
        } else {
          side = o.name === 'Over' ? 'over' : 'under';
          line = Number(o.point);
          const unit = sport === 'F' ? 'golos' : sport === 'B' ? 'pontos' : 'jogos';
          label = `${side === 'over' ? 'Mais de' : 'Menos de'} ${line} ${unit}`;
        }

        const cal = calibrateProb(model, pBase, {
          sport,
          market: mk,
          side,
          odd: bestPrice,
        });
        const baseConf = pin
          ? 82
          : solo
            ? mine.k === 'pinnacle'
              ? 75
              : 62
            : Math.min(76, 44 + 4 * ref.length);
        const conf = clamp(baseConf + cal.confAdj, 35, 95);
        const evVal = cal.p * bestPrice - 1;

        candidates.push({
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
          pBase: +pBase.toFixed(4),
          pModel: +cal.p.toFixed(4),
          ev: +evVal.toFixed(4),
          conf,
        });
      });
    }
  }
  return candidates;
}

function addDailySimulations(sim, events) {
  const existingPickKeys = new Set(
    sim.picks.filter((p) => p.status === 'PENDING').map((p) => p.key)
  );
  const pendingCount = sim.picks.filter((p) => p.status === 'PENDING').length;
  if (pendingCount >= 18) return { addedPicks: 0, addedTickets: 0 };

  // Preferir jogos nas próximas 72h para liquidar mais depressa e acelerar aprendizagem
  const nearCutoff = Date.now() + 96 * 3600 * 1000;
  const allCandidates = extractCandidateLegs(events, sim.model);
  const nearCandidates = allCandidates.filter((c) => Date.parse(c.commenceTime) <= nearCutoff);
  const pool = nearCandidates.length >= 8 ? nearCandidates : allCandidates;

  const chosen = [];
  const usedEvents = new Set(
    sim.picks.filter((p) => p.status === 'PENDING').map((p) => p.eventId)
  );

  // Selecionar até 3 melhores por desporto (B, F, T) ordenadas por score (EV calibrado + confiança)
  for (const sp of ['B', 'F', 'T']) {
    const spPool = pool
      .filter(
        (c) =>
          c.sport === sp &&
          c.odd >= 1.25 &&
          c.odd <= 3.6 &&
          !existingPickKeys.has(c.key) &&
          !usedEvents.has(c.eventId)
      )
      .sort((a, b) => b.ev + b.pModel * 0.15 - (a.ev + a.pModel * 0.15));

    let count = 0;
    for (const c of spPool) {
      if (count >= 3) break;
      usedEvents.add(c.eventId);
      existingPickKeys.add(c.key);
      chosen.push(c);
      count += 1;
    }
  }

  const now = Date.now();
  for (const c of chosen) {
    const kellyRaw = c.ev > 0 ? ((c.pModel * c.odd - 1) / (c.odd - 1)) * 0.25 : 0.01;
    const stake = +clamp( kellyRaw * Math.max(50, sim.bankCurrent), 1, 3 ).toFixed(2);
    sim.picks.unshift({
      id: `sim_${now}_${Math.random().toString(36).slice(2, 7)}`,
      ...c,
      stake,
      createdAt: now,
      status: 'PENDING',
      score: null,
      settledAt: null,
      pnl: 0,
    });
  }

  // Gerar até 2 combinadas simuladas do dia se houver < 4 combinadas pendentes
  let addedTickets = 0;
  const pendingTickets = sim.tickets.filter((t) => t.status === 'PENDING').length;
  if (pendingTickets < 4 && pool.length >= 4) {
    const safeLegs = [];
    const seenEv = new Set();
    for (const c of [...pool]
      .filter((x) => x.odd >= 1.2 && x.odd <= 2.2)
      .sort((a, b) => b.pModel - a.pModel)) {
      if (seenEv.has(c.eventId)) continue;
      seenEv.add(c.eventId);
      safeLegs.push(c);
      if (safeLegs.length === 2) break;
    }

    const multiLegs = [];
    const seenMultiEv = new Set();
    for (const sp of ['B', 'F', 'T']) {
      const best = pool
        .filter((x) => x.sport === sp && x.odd >= 1.25 && x.odd <= 2.8 && !seenMultiEv.has(x.eventId))
        .sort((a, b) => b.ev + b.pModel * 0.2 - (a.ev + a.pModel * 0.2))[0];
      if (best) {
        seenMultiEv.add(best.eventId);
        multiLegs.push(best);
      }
    }

    const ticketDefs = [
      ['Dupla Conservadora IA', safeLegs],
      ['Tripla Multi-Desporto IA', multiLegs],
    ];

    for (const [title, legs] of ticketDefs) {
      if (legs.length < 2) continue;
      const sig = legs.map((l) => l.key).sort().join('|');
      if (sim.tickets.some((t) => t.sig === sig && t.status === 'PENDING')) continue;
      const totalOdd = +legs.reduce((acc, l) => acc * l.odd, 1).toFixed(2);
      const totalProb = +legs.reduce((acc, l) => acc * l.pModel, 1).toFixed(4);
      sim.tickets.unshift({
        id: `tk_${now}_${Math.random().toString(36).slice(2, 6)}`,
        sig,
        title,
        odd: totalOdd,
        pModel: totalProb,
        stake: 1.5,
        createdAt: now,
        status: 'PENDING',
        settledAt: null,
        pnl: 0,
        legs: legs.map((l) => ({ ...l, status: 'PENDING', score: null })),
      });
      addedTickets += 1;
    }
  }

  sim.picks = sim.picks.slice(0, 250);
  sim.tickets = sim.tickets.slice(0, 80);
  sim.updatedAt = Date.now();
  return { addedPicks: chosen.length, addedTickets };
}

// ---------- Fallback Ténis Real (Unibet / Kambi EU) ----------
async function fetchKambiTennisFallback() {
  try {
    const res = await fetch(KAMBI_TENNIS_URL, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const rawEvents = Array.isArray(data?.events) ? data.events : [];
    const minStart = Date.now() + 20 * 60 * 1000;

    const tierScore = (pathNames) => {
      const joined = pathNames.join(' ').toLowerCase();
      if (/atp|wta|grand slam|united cup|davis cup|billie jean/.test(joined)) return 0;
      if (/exhibition|six kings|challenger/.test(joined)) return 1;
      if (/itf/.test(joined)) return 2;
      return 3;
    };

    const parsed = [];
    for (const item of rawEvents) {
      const ev = item?.event;
      if (!ev || !ev.homeName || !ev.awayName || !ev.start) continue;
      const startMs = Date.parse(ev.start);
      if (!Number.isFinite(startMs) || startMs < minStart) continue;

      const pathNames = Array.isArray(ev.path)
        ? ev.path.map((p) => p?.name).filter(Boolean)
        : [];
      if (pathNames.some((n) => /tournament bets/i.test(n))) continue;

      const offers = Array.isArray(item.betOffers) ? item.betOffers : [];
      const matchOffer = offers.find(
        (b) =>
          Array.isArray(b?.outcomes) &&
          b.outcomes.length === 2 &&
          (b.betOfferType?.name === 'Match' || /match/i.test(b.criterion?.label || ''))
      );
      if (!matchOffer) continue;

      const outHome =
        matchOffer.outcomes.find((o) => o.type === 'OT_ONE') || matchOffer.outcomes[0];
      const outAway =
        matchOffer.outcomes.find((o) => o.type === 'OT_TWO') || matchOffer.outcomes[1];
      const priceHome = Number(outHome?.odds) / 1000;
      const priceAway = Number(outAway?.odds) / 1000;
      if (!(priceHome > 1.01) || !(priceAway > 1.01)) continue;

      const tourTitle = pathNames.slice(1).join(' · ') || ev.group || 'Ténis';

      parsed.push({
        tier: tierScore(pathNames),
        startMs,
        event: {
          id: `kambi_${ev.id}`,
          sport_key: 'tennis_live',
          sport_title: tourTitle,
          commence_time: ev.start,
          home_team: String(ev.homeName),
          away_team: String(ev.awayName),
          bookmakers: [
            {
              key: 'unibet_fr',
              title: 'Unibet',
              markets: [
                {
                  key: 'h2h',
                  outcomes: [
                    { name: String(ev.homeName), price: +priceHome.toFixed(2) },
                    { name: String(ev.awayName), price: +priceAway.toFixed(2) },
                  ],
                },
              ],
            },
          ],
        },
      });
    }

    parsed.sort((a, b) => a.tier - b.tier || a.startMs - b.startMs);
    return parsed.slice(0, 24).map((x) => x.event);
  } catch (err) {
    console.warn(`[AVISO] Fallback público de ténis indisponível: ${redact(err.message || err)}`);
    return [];
  }
}

async function main() {
  const oddsPath = fileURLToPath(new URL('../odds.json', import.meta.url));
  const simPath = fileURLToPath(new URL('../sim.json', import.meta.url));

  const sim = loadSim(simPath);

  console.log('A verificar apostas simuladas pendentes para liquidação (GREEN/RED)...');
  const settledCount = await settlePendingSimulations(sim);
  console.log(
    `Liquidação concluída: ${settledCount} apostas liquidadas nesta execução (Histórico IA: ${sim.model.greens} GREEN / ${sim.model.reds} RED).`
  );

  console.log('A consultar desportos ativos na The Odds API...');
  const sports = await apiGet('');
  if (!Array.isArray(sports)) {
    throw new Error('Resposta inválida ao listar desportos ativos.');
  }

  const activeKeys = sports
    .filter((s) => s && s.active && !s.has_outrights && typeof s.key === 'string')
    .map((s) => s.key);

  const bballKeys = BASKETBALL_LEAGUES.filter((k) => activeKeys.includes(k));
  const soccerKeys = PRIMARY_SOCCER_LEAGUES.filter((k) => activeKeys.includes(k));
  const tennisKeys = activeKeys.filter((k) => k.startsWith('tennis_')).slice(0, 2);

  const selectedKeys = [...bballKeys, ...soccerKeys, ...tennisKeys];
  console.log(
    `Competições principais selecionadas (${selectedKeys.length}): ${selectedKeys.join(', ') || 'nenhuma'}`
  );

  const events = [];
  let attempted = 0;
  let failed = 0;
  let soccerCount = 0;
  let tennisCount = 0;

  async function pullLeague(sportKey, days) {
    attempted += 1;
    try {
      const data = await apiGet(`/${encodeURIComponent(sportKey)}/odds`, {
        regions: 'eu',
        markets: 'h2h,totals',
        oddsFormat: 'decimal',
        commenceTimeTo: isoWindow(days),
      });
      if (!Array.isArray(data)) {
        throw new Error('Formato de resposta inesperado');
      }
      events.push(...data);
      if (sportKey.startsWith('soccer_')) soccerCount += data.length;
      if (sportKey.startsWith('tennis_')) tennisCount += data.length;
      console.log(`[OK] ${sportKey} (${days}d): ${data.length} jogos`);
    } catch (err) {
      failed += 1;
      console.warn(`[FALHA] ${sportKey}: ${redact(err.message || err)}`);
    }
  }

  for (const key of bballKeys) {
    await pullLeague(key, 7);
  }
  for (const key of soccerKeys) {
    await pullLeague(key, 14);
  }
  if (soccerCount < 10) {
    for (const extraKey of FALLBACK_SOCCER_LEAGUES.filter((k) => activeKeys.includes(k))) {
      if (soccerCount >= 15) break;
      await pullLeague(extraKey, 14);
    }
  }
  for (const key of tennisKeys) {
    await pullLeague(key, 14);
  }

  if (attempted > 0 && failed === attempted) {
    throw new Error(
      `Todas as ${attempted} competições falharam. O ficheiro odds.json anterior foi preservado.`
    );
  }

  if (tennisCount === 0) {
    console.log(
      'Sem torneios ATP/WTA ativos na The Odds API neste momento; a obter jogos reais de ténis via feed europeu complementar...'
    );
    const fallbackTennis = await fetchKambiTennisFallback();
    if (fallbackTennis.length > 0) {
      events.push(...fallbackTennis);
      tennisCount += fallbackTennis.length;
      console.log(`[OK] tennis_live (Unibet EU): ${fallbackTennis.length} jogos`);
    }
  }

  const { addedPicks, addedTickets } = addDailySimulations(sim, events);
  console.log(
    `Simulação IA: +${addedPicks} apostas simples e +${addedTickets} combinadas registadas para acompanhamento automático.`
  );

  const usedNum = requestsUsed !== null ? Number(requestsUsed) : null;
  const remNum = requestsRemaining !== null ? Number(requestsRemaining) : null;
  const lastNum = requestsLast !== null ? Number(requestsLast) : null;

  const oddsPayload = {
    at: Date.now(),
    quota: {
      used: Number.isFinite(usedNum) ? usedNum : null,
      remaining: Number.isFinite(remNum) ? remNum : null,
      limit:
        Number.isFinite(usedNum) && Number.isFinite(remNum) ? usedNum + remNum : 500,
      lastCost: Number.isFinite(lastNum) ? lastNum : null,
    },
    events,
  };

  const oddsTmp = `${oddsPath}.tmp`;
  writeFileSync(oddsTmp, JSON.stringify(oddsPayload, null, 2) + '\n', 'utf8');
  renameSync(oddsTmp, oddsPath);

  const simTmp = `${simPath}.tmp`;
  writeFileSync(simTmp, JSON.stringify(sim, null, 2) + '\n', 'utf8');
  renameSync(simTmp, simPath);

  console.log(
    `Total recolhido: ${events.length} jogos (Futebol: ${soccerCount}, Ténis: ${tennisCount}, Basquetebol: ${events.length - soccerCount - tennisCount}).`
  );
  console.log(
    `Headers The Odds API — x-requests-used: ${requestsUsed ?? 'n/d'} | x-requests-remaining: ${requestsRemaining ?? 'n/d'}`
  );
}

main().catch((err) => {
  console.error(`Erro ao atualizar odds: ${redact(err.message || err)}`);
  if (requestsUsed !== null || requestsRemaining !== null) {
    console.error(
      `Headers The Odds API — x-requests-used: ${requestsUsed ?? 'n/d'} | x-requests-remaining: ${requestsRemaining ?? 'n/d'}`
    );
  }
  process.exit(1);
});
