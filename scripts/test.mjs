import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeOutcome as g, namesMatch as n, buildDailyFiveCombos, pruneCombosHistory, updateAgentClosingLines, extractCandidateLegs, sgTeamMatch, sortLastFiveNewest, normalizeMatchScore, classifySoccerInjury, summarizeInjuryImpact, computeSeasonSplitsFromSchedule, extractStandingsEntries, ESPN_MAP } from './fetch_odds.mjs';
import { createEmptyAgentsState, selectAgentPicks, reviewAllAgents, computeContextAdjustment, computeDynamicStake, computeAgentMerit } from './agents.mjs';
import { buildAlertMessages, sendTelegramAlert } from './notify_telegram.mjs';

test('liquidação', () => {
  assert.equal(g({ market: 'h2h', side: 'home' }, 2, 1), 'GREEN');
  assert.equal(g({ market: 'h2h', side: 'away' }, 2, 1), 'RED');
  assert.equal(g({ market: 'h2h', side: 'home' }, 1, 1), 'VOID');
  assert.equal(g({ market: 'h2h', side: 'home', threeWay: true }, 1, 1), 'RED');
  assert.equal(g({ market: 'totals', side: 'over', line: 2.5 }, 2, 1), 'GREEN');
  assert.equal(g({ sport: 'T', market: 'totals', side: 'under', line: 22.5 }, 1, 0), 'VOID');
  assert.equal(g({ market: 'spreads', side: 'home', line: -1.5 }, 2, 0), 'GREEN');
  assert.equal(g({ market: 'spreads', side: 'home', line: -1.5 }, 2, 1), 'RED');
  assert.equal(g({ market: 'spreads', side: 'home', line: -1 }, 2, 1), 'VOID');
  assert.equal(g({ market: 'spreads', side: 'away', line: 5.5 }, 100, 96), 'GREEN');
});

test('nomes', () => {
  assert.ok(n('Tottenham Hotspur', 'Tottenham'));
  assert.ok(!n('Manchester United', 'West Ham United'));
  assert.ok(n('A. Sabalenka', 'Aryna Sabalenka', true));
});

test('multi-agente: filtro por desporto e combinadas sem correlação', () => {
  const now = Date.now();
  const future = new Date(now + 12 * 36e5).toISOString();
  const cands = [
    { key: 'b1:h2h:home:', eventId: 'b1', sport: 'B', league: 'NBA', home: 'A', away: 'B', commenceTime: future, market: 'h2h', side: 'home', odd: 1.5, pBase: 0.67, pModel: 0.67, ev: 0.005, refSource: 'Pinnacle', label: 'A' },
    { key: 'b2:h2h:home:', eventId: 'b2', sport: 'B', league: 'NBA', home: 'C', away: 'D', commenceTime: future, market: 'h2h', side: 'home', odd: 1.6, pBase: 0.64, pModel: 0.64, ev: 0.024, refSource: 'Pinnacle', label: 'C' },
    { key: 'f1:h2h:home:', eventId: 'f1', sport: 'F', league: 'EPL', home: 'E', away: 'F', commenceTime: future, market: 'h2h', side: 'home', odd: 1.7, pBase: 0.60, pModel: 0.60, ev: 0.02, refSource: 'Pinnacle', label: 'E' },
    { key: 't1:totals:over:', eventId: 't1', sport: 'T', league: 'ATP', home: 'G', away: 'H', commenceTime: future, market: 'totals', side: 'over', odd: 1.85, pBase: 0.56, pModel: 0.56, ev: 0.036, refSource: 'Pinnacle', label: 'Over' },
  ];
  const st = createEmptyAgentsState();
  const futebol = st.agents.find((a) => a.id === 'futebol');
  const basket = st.agents.find((a) => a.id === 'basket');
  const combos = st.agents.find((a) => a.id === 'combinadas');

  const fp = selectAgentPicks(futebol, cands, new Set(), now);
  assert.equal(fp.picks.length, 1);
  assert.equal(fp.picks[0].sport, 'F');

  const bp = selectAgentPicks(basket, cands, new Set(), now);
  assert.equal(bp.picks.length, 2);
  assert.ok(bp.picks.every((p) => p.sport === 'B'));

  const cp = selectAgentPicks(combos, cands, new Set(), now);
  assert.equal(cp.tickets.length, 1);
  assert.equal(new Set(cp.tickets[0].legs.map((l) => l.eventId)).size, cp.tickets[0].legs.length);
});

test('multi-agente: revisão atualiza banca e reduz stake em drawdown', () => {
  const now = Date.now();
  const st = createEmptyAgentsState();
  const valor = st.agents.find((a) => a.id === 'valor');
  const initStake = valor.strategy.stakePct;
  const picks = Array.from({ length: 12 }, (_, i) => ({
    id: `p${i}`,
    agentId: 'valor',
    sport: 'B',
    market: 'h2h',
    odd: 2.0,
    pModel: 0.55,
    stake: 1.5,
    pnl: -1.5,
    status: 'RED',
    settledAt: now - 36e5,
  }));
  reviewAllAgents(st, { picks, tickets: [] }, picks, now);
  assert.equal(valor.bankCurrent, 82);
  assert.equal(valor.stats.reds, 12);
  assert.ok(valor.strategy.stakePct < initStake);
  assert.ok(valor.journal.length === 1);
});

test('multi-agente: forma recente e resultados ajustam EV e bloqueiam má série no conservador', () => {
  const now = Date.now();
  const future = new Date(now + 12 * 36e5).toISOString();
  const cands = [
    { key: 'cold:h2h:home:', eventId: 'cold', sport: 'F', league: 'EPL', home: 'Cold FC', away: 'Hot FC', commenceTime: future, market: 'h2h', side: 'home', odd: 1.55, pBase: 0.66, pModel: 0.66, ev: 0.023, refSource: 'Pinnacle', label: 'Cold FC' },
    { key: 'hot:h2h:home:', eventId: 'hot', sport: 'F', league: 'EPL', home: 'Form FC', away: 'Slump FC', commenceTime: future, market: 'h2h', side: 'home', odd: 1.55, pBase: 0.64, pModel: 0.64, ev: -0.008, refSource: 'Pinnacle', label: 'Form FC' },
  ];
  const ctx = {
    cold: { home: { form: 'LLLLL', avgF: 0.4, avgA: 2.2, injuries: [] }, away: { form: 'WWWWW', avgF: 2.4, avgA: 0.6, injuries: [] } },
    hot: { home: { form: 'WWWWW', avgF: 2.6, avgA: 0.6, injuries: [] }, away: { form: 'LLLLL', avgF: 0.5, avgA: 2.1, injuries: [] } },
  };
  const st = createEmptyAgentsState();
  const cons = st.agents.find((a) => a.id === 'conservador');
  const res = selectAgentPicks(cons, cands, new Set(), now, ctx);
  assert.equal(res.picks.length, 1);
  assert.equal(res.picks[0].eventId, 'hot');
  assert.ok(res.picks[0].ctxDelta > 0);
  assert.ok(res.picks[0].formNote && res.picks[0].formNote.includes('VVVVV'));
});

test('multi-agente: 6 pilares (remates à baliza, 3P%, defesa, casa/fora e impacto real de lesões)', () => {
  const now = Date.now();
  const future = new Date(now + 12 * 36e5).toISOString();
  // Estrela lesionada pesa muito mais que 2 suplentes
  const starCtx = {
    home: {
      form: 'WDWWW', splitRec: '7-1-0', rank: 2, avgF: 2.3, avgA: 0.7,
      stats: { sotF: 6.4, sotA: 2.4, poss: 61, csRate: 60 },
      injuryImpact: { score: 0.3, level: 'baixo', summary: '1 suplente fora' },
    },
    away: {
      form: 'LLDLL', splitRec: '1-1-6', rank: 16, avgF: 0.8, avgA: 2.0,
      stats: { sotF: 2.7, sotA: 6.1, poss: 42, csRate: 10 },
      injuryImpact: { score: 4.0, level: 'alto', summary: '2 baixas críticas' },
    },
  };
  const strongAdj = computeContextAdjustment({ sport: 'F', market: 'h2h', side: 'home', odd: 1.75, pModel: 0.56, ev: -0.02 }, starCtx);
  const weakAdj = computeContextAdjustment({ sport: 'F', market: 'h2h', side: 'away', odd: 4.0, pModel: 0.27, ev: 0.08 }, starCtx);
  assert.ok(strongAdj.fundScore >= 70);
  assert.ok(weakAdj.fundScore <= 30);
  assert.ok(strongAdj.scouting.reasons.some((r) => /Remates à baliza/i.test(r)));

  const bCtx = {
    home: { form: 'WWWLW', splitRec: '12-2', avgF: 118, avgA: 106, stats: { ppg: 118, oppg: 106, fgPct: 49.5, fg3Pct: 39.2, reb: 46, ast: 29, tov: 12, stl: 9, blk: 6 }, injuryImpact: { score: 0 } },
    away: { form: 'LLWLL', splitRec: '3-11', avgF: 104, avgA: 119, stats: { ppg: 104, oppg: 119, fgPct: 43.2, fg3Pct: 32.1, reb: 40, ast: 21, tov: 16, stl: 6, blk: 3 }, injuryImpact: { score: 2.8 } },
  };
  const bAdj = computeContextAdjustment({ sport: 'B', market: 'h2h', side: 'home', odd: 1.45, pModel: 0.68, ev: -0.014 }, bCtx);
  assert.ok(bAdj.fundScore >= 70);
  assert.ok(bAdj.scouting.reasons.some((r) => /3P%/i.test(r)));

  // Futebol agent deve recusar equipa sem fundamentos e com estrelas lesionadas mesmo com +EV bruto
  const st = createEmptyAgentsState();
  const fut = st.agents.find((a) => a.id === 'futebol');
  const blocked = selectAgentPicks(
    fut,
    [{ key: 'x:h2h:away:', eventId: 'ev1', sport: 'F', league: 'EPL', home: 'A', away: 'B', commenceTime: future, market: 'h2h', side: 'away', odd: 2.8, pBase: 0.39, pModel: 0.39, ev: 0.092, refSource: 'Pinnacle', label: 'B' }],
    new Set(),
    now,
    { ev1: starCtx }
  );
  assert.equal(blocked.picks.length, 0);
});

test('multi-agente: gestão dinâmica 5€–10€ e aprendizagem diária imediata', () => {
  const st = createEmptyAgentsState();
  const val = st.agents.find((a) => a.id === 'valor');
  const low = computeDynamicStake(val, { ev: 0.005, fundScore: 48, _w: 1 }, 100, false);
  const high = computeDynamicStake(val, { ev: 0.06, fundScore: 72, _w: 1.15 }, 100, false);
  assert.ok(low.stake >= 5 && low.stake <= 10, `expected 5..10 got ${low.stake}`);
  assert.ok(high.stake >= low.stake && high.stake <= 10, `expected high >= low <= 10 got ${high.stake}`);

  // Aprendizagem imediata após 1 aposta + preservação do diário no mesmo dia em execução calma
  const now = Date.now();
  const p1 = { id: 'p1', agentId: 'valor', sport: 'B', market: 'h2h', odd: 2.0, pModel: 0.55, fundScore: 66, stake: 7, pnl: 7, status: 'GREEN', settledAt: now };
  reviewAllAgents(st, { picks: [p1], tickets: [] }, [p1], now);
  assert.ok(val.strategy.weights['B|h2h|mid'] > 1, 'peso deve subir logo após GREEN');
  assert.equal(val.learning.highFund.n, 1);
  assert.equal(val.learning.totalUpdates, 1);
  // Segunda execução calma no mesmo dia não pode apagar a lição real!
  reviewAllAgents(st, { picks: [p1], tickets: [] }, [], now + 60000);
  assert.ok(val.journal[0].lessons.some((l) => /1 resolvidas agora/.test(l)));
});

test('histórico 7 dias das 5 combinadas: retenção e limites', () => {
  const now = Date.now();
  const old = { date: '2026-12-01', createdAt: now - 10 * 864e5, combos: [] };
  const recent = { date: '2026-12-23', createdAt: now - 2 * 864e5, combos: [] };
  const hist = pruneCombosHistory({ updatedAt: 0, days: [old, recent] }, now);
  assert.equal(hist.days.length, 1);
  assert.equal(hist.days[0].date, '2026-12-23');

  const future = new Date(now + 24 * 36e5).toISOString();
  const cands = [
    { key: '1', eventId: 'e1', sport: 'F', sportKey: 'soccer_epl', league: 'EPL', home: 'A', away: 'B', commenceTime: future, threeWay: true, market: 'h2h', side: 'home', odd: 1.45, pModel: 0.71, ev: 0.03, conf: 80, refSource: 'Pinnacle', label: 'A' },
    { key: '2', eventId: 'e2', sport: 'B', sportKey: 'basketball_nba', league: 'NBA', home: 'C', away: 'D', commenceTime: future, threeWay: false, market: 'h2h', side: 'home', odd: 1.65, pModel: 0.63, ev: 0.04, conf: 80, refSource: 'Pinnacle', label: 'C' },
    { key: '3', eventId: 'e3', sport: 'B', sportKey: 'basketball_nba', league: 'NBA', home: 'E', away: 'F', commenceTime: future, threeWay: false, market: 'h2h', side: 'home', odd: 1.80, pModel: 0.58, ev: 0.044, conf: 78, refSource: 'Pinnacle', label: 'E' },
    { key: '4', eventId: 'e4', sport: 'T', sportKey: 'tennis_atp', league: 'ATP', home: 'G', away: 'H', commenceTime: future, threeWay: false, market: 'h2h', side: 'home', odd: 1.55, pModel: 0.66, ev: 0.023, conf: 75, refSource: 'Pinnacle', label: 'G' },
  ];
  const combos = buildDailyFiveCombos(cands, now);
  assert.ok(combos.length >= 3);
  assert.ok(combos.every((c) => c.odd <= 25 && c.pModel >= 0.04));
});

test('7.º pilar: H2H e fadiga Back-to-Back (NBA) ajustam fundamento', () => {
  const ctx = {
    h2h: { summary: 'Home leads 4-1', homeWins: 4, awayWins: 1, draws: 0, total: 5 },
    home: { form: 'WWLWW', restDays: 3, isB2B: false, injuryImpact: { score: 0 } },
    away: { form: 'WWLWW', restDays: 1, isB2B: true, injuryImpact: { score: 0 } },
  };
  const hAdj = computeContextAdjustment({ sport: 'B', market: 'h2h', side: 'home', odd: 1.8, pModel: 0.54, ev: -0.028 }, ctx);
  const aAdj = computeContextAdjustment({ sport: 'B', market: 'h2h', side: 'away', odd: 2.05, pModel: 0.46, ev: -0.057 }, ctx);
  assert.ok(hAdj.scouting.pillars.h2hRest > 0);
  assert.ok(aAdj.scouting.pillars.h2hRest < 0);
  assert.ok(hAdj.fundScore > aAdj.fundScore);
  assert.ok(hAdj.scouting.reasons.some((r) => /Back-to-Back/i.test(r)));
});

test('rastreador CLV por agente e estatísticas de fecho', () => {
  const now = Date.now();
  const st = createEmptyAgentsState();
  const val = st.agents.find((a) => a.id === 'valor');
  const sim = {
    model: { buckets: {} },
    picks: [{ id: 'c1', key: 'e1:h2h:home:', eventId: 'e1', agentId: 'valor', sport: 'B', market: 'h2h', side: 'home', odd: 2.10, pModel: 0.52, stake: 7, pnl: 7.7, status: 'GREEN', commenceTime: new Date(now + 36e5).toISOString(), settledAt: now }],
    tickets: [],
  };
  updateAgentClosingLines(sim, [], [{ key: 'e1:h2h:home:', eventId: 'e1', market: 'h2h', side: 'home', odd: 2.05, close: 1.90 }], now);
  assert.equal(sim.picks[0].closeOdd, 1.9);
  assert.ok(sim.picks[0].clv > 0.1);
  reviewAllAgents(st, sim, sim.picks, now);
  assert.equal(val.stats.clvCount, 1);
  assert.equal(val.stats.clvBeatRate, 1);
  assert.ok(val.stats.clvAvg > 0.1);
});

test('alertas Telegram: formata mensagens e ignora com segurança sem secrets', async () => {
  const st = createEmptyAgentsState();
  const { alerts, telegramText } = buildAlertMessages({
    settled: [{ id: 's1', agentId: 'conservador', label: 'Vencedor Boston', home: 'Boston', away: 'Miami', score: '112-104', status: 'GREEN', pnl: 4.5 }],
    newPicks: [{ id: 'p1', agentId: 'valor', label: 'Vencedor Lakers', home: 'Lakers', away: 'Sixers', odd: 1.75, stake: 9, fundScore: 74, stakeTier: 'alta', ev: 0.06, scouting: { reasons: ['FG%/3P%: 49%/39% vs 44%/33%'] } }],
    agentsState: st,
    contextMatches: { ev1: { home: { injuries: [{ name: 'Star Player', status: 'Out', impact: 'alto', statSummary: '25.0 pts · 34 min' }] }, away: { injuries: [] } } },
    events: [{ id: 'ev1', home_team: 'Team A', away_team: 'Team B' }],
  });
  assert.ok(alerts.length === 3);
  assert.ok(telegramText.includes('Alta convicção') || telegramText.includes('Vencedor Lakers'));
  const res = await sendTelegramAlert(telegramText, {});
  assert.equal(res.sent, false);
  assert.equal(res.reason, 'missing_secrets');
});

test('liquidação DC (1X/X2/12) e DNB', () => {
  assert.equal(g({ market: 'dc', side: 'dc1x' }, 2, 1), 'GREEN');
  assert.equal(g({ market: 'dc', side: 'dc1x' }, 1, 1), 'GREEN');
  assert.equal(g({ market: 'dc', side: 'dc1x' }, 0, 2), 'RED');
  assert.equal(g({ market: 'dc', side: 'dcx2' }, 1, 1), 'GREEN');
  assert.equal(g({ market: 'dc', side: 'dcx2' }, 0, 1), 'GREEN');
  assert.equal(g({ market: 'dc', side: 'dcx2' }, 2, 0), 'RED');
  assert.equal(g({ market: 'dc', side: 'dc12' }, 2, 1), 'GREEN');
  assert.equal(g({ market: 'dc', side: 'dc12' }, 1, 1), 'RED');
  assert.equal(g({ market: 'dnb', side: 'home' }, 2, 1), 'GREEN');
  assert.equal(g({ market: 'dnb', side: 'home' }, 1, 1), 'VOID');
  assert.equal(g({ market: 'dnb', side: 'home' }, 0, 1), 'RED');
  assert.equal(g({ market: 'dnb', side: 'away' }, 1, 2), 'GREEN');
  assert.equal(g({ market: 'dnb', side: 'away' }, 1, 1), 'VOID');
});

test('extractCandidateLegs gera DC (1X/X2) e DNB com odds dutching exatas e sem +EV artificial', () => {
  const future = new Date(Date.now() + 24 * 36e5).toISOString();
  // Odds justas (~100% overround): Home 2.00 (50%), Draw 4.00 (25%), Away 4.00 (25%)
  const events = [{
    id: 'fx1',
    sport_key: 'soccer_epl',
    sport_title: 'EPL',
    home_team: 'Home FC',
    away_team: 'Away FC',
    commence_time: future,
    bookmakers: [{
      key: 'pinnacle',
      title: 'Pinnacle',
      markets: [{
        key: 'h2h',
        outcomes: [
          { name: 'Home FC', price: 2.0 },
          { name: 'Draw', price: 4.0 },
          { name: 'Away FC', price: 4.0 },
        ],
      }],
    }],
  }];
  const legs = extractCandidateLegs(events, { buckets: {} });
  const dc1x = legs.find((l) => l.market === 'dc' && l.side === 'dc1x');
  const dcx2 = legs.find((l) => l.market === 'dc' && l.side === 'dcx2');
  const dnbH = legs.find((l) => l.market === 'dnb' && l.side === 'home');
  const dnbA = legs.find((l) => l.market === 'dnb' && l.side === 'away');
  assert.ok(dc1x && dcx2 && dnbH && dnbA, 'deve gerar 1X, X2, DNB1 e DNB2');
  // 1 / (1/2 + 1/4) = 1.33, P = 0.75
  assert.equal(dc1x.odd, 1.33);
  assert.ok(Math.abs(dc1x.pBase - 0.75) < 0.01);
  assert.ok(Math.abs(dc1x.ev) < 0.01, `EV 1X deve ser ~0, obtido ${dc1x.ev}`);
  // 1 / (1/4 + 1/4) = 2.00, P = 0.50
  assert.equal(dcx2.odd, 2.0);
  assert.ok(Math.abs(dcx2.pBase - 0.5) < 0.01);
  // 2.0 * (1 - 1/4) = 1.50, P = 0.5/0.75 = 0.6667
  assert.equal(dnbH.odd, 1.5);
  assert.ok(Math.abs(dnbH.pBase - 2 / 3) < 0.01);
  assert.ok(Math.abs(dnbH.ev) < 0.01);
  assert.equal(dc1x.refSource, 'Pinnacle');
  assert.equal(dc1x.threeWay, false);
});

test('multi-agente: DC (1X/X2) e DNB ajustam contexto, escolhem 1 pick/evento e aprendem por segmento', () => {
  const now = Date.now();
  const future = new Date(now + 12 * 36e5).toISOString();
  const ctx = {
    evdc: {
      home: { form: 'WDWWW', avgF: 2.0, avgA: 0.8, stats: { sotF: 5.8, sotA: 2.8, csRate: 50 }, injuryImpact: { score: 0 } },
      away: { form: 'LLDLL', avgF: 0.8, avgA: 1.9, stats: { sotF: 2.9, sotA: 5.5, csRate: 10 }, injuryImpact: { score: 1.5 } },
    },
  };
  const dc1xAdj = computeContextAdjustment({ sport: 'F', market: 'dc', side: 'dc1x', odd: 1.35, pModel: 0.74, ev: -0.001 }, ctx.evdc);
  const h2hAdj = computeContextAdjustment({ sport: 'F', market: 'h2h', side: 'home', odd: 1.85, pModel: 0.54, ev: -0.001 }, ctx.evdc);
  const dnbAdj = computeContextAdjustment({ sport: 'F', market: 'dnb', side: 'home', odd: 1.48, pModel: 0.67, ev: -0.008 }, ctx.evdc);
  assert.ok(dc1xAdj.delta > 0 && dnbAdj.delta > 0);
  assert.ok(dc1xAdj.delta < h2hAdj.delta, 'DC deve amortecer o delta direcional');
  assert.ok(dnbAdj.delta < h2hAdj.delta, 'DNB deve amortecer ligeiramente o delta direcional');
  assert.equal(dc1xAdj.fundScore, h2hAdj.fundScore, 'fundScore deve refletir o mesmo rawDelta');

  const cands = [
    { key: 'evdc:dc:dc1x:', eventId: 'evdc', sport: 'F', league: 'EPL', home: 'A', away: 'B', commenceTime: future, threeWay: false, market: 'dc', side: 'dc1x', odd: 1.36, pBase: 0.73, pModel: 0.73, ev: -0.007, refSource: 'Pinnacle', label: 'Dupla Hipótese A ou Empate (1X)' },
    { key: 'evdc:dnb:home:', eventId: 'evdc', sport: 'F', league: 'EPL', home: 'A', away: 'B', commenceTime: future, threeWay: false, market: 'dnb', side: 'home', odd: 1.52, pBase: 0.66, pModel: 0.66, ev: 0.003, refSource: 'Pinnacle', label: 'DNB A (Empate Anula)' },
    { key: 'evdc:h2h:home:', eventId: 'evdc', sport: 'F', league: 'EPL', home: 'A', away: 'B', commenceTime: future, threeWay: true, market: 'h2h', side: 'home', odd: 2.05, pBase: 0.49, pModel: 0.49, ev: 0.004, refSource: 'Pinnacle', label: 'Vencedor A' },
  ];
  const st = createEmptyAgentsState();
  const cons = st.agents.find((a) => a.id === 'conservador');
  const res = selectAgentPicks(cons, cands, new Set(), now, ctx);
  assert.equal(res.picks.length, 1, 'apenas 1 pick por evento');
  assert.ok(['dc', 'dnb'].includes(res.picks[0].market));

  // Aprendizagem cria pesos separados para F|dc|... e F|dnb|...
  const settled = [
    { ...res.picks[0], market: 'dc', side: 'dc1x', odd: 1.36, stake: 8, pnl: 2.88, status: 'GREEN', settledAt: now },
    { ...res.picks[0], id: 'p_dnb', market: 'dnb', side: 'home', odd: 1.60, stake: 7, pnl: -7, status: 'RED', settledAt: now },
  ];
  reviewAllAgents(st, { picks: settled, tickets: [] }, settled, now);
  assert.ok(cons.strategy.weights['F|dc|fav'] > 1);
  assert.ok(cons.strategy.weights['F|dnb|mid'] < 1);
});

test('cérebro IA: gradiente L2 nos pilares, shadow learning deduplicado, spreads NBA e mérito', () => {
  const now = Date.now();
  const future = new Date(now + 12 * 36e5).toISOString();
  const st = createEmptyAgentsState();
  const bk = st.agents.find((a) => a.id === 'basket');
  const startOff = bk.brain.pillarWeights.off;

  const pWin = {
    id: 'bk_g1', agentId: 'basket', sport: 'B', league: 'NBA', market: 'h2h', side: 'home',
    home: 'Boston', away: 'Miami', odd: 1.65, pBase: 0.58, pModel: 0.62, fundScore: 68,
    stake: 8, pnl: 5.2, status: 'GREEN', settledAt: now,
    scouting: { pillars: { form: 0.01, off: 0.03, def: 0.02, home: 0.01, inj: 0, h2hRest: 0.02 }, reasons: ['3P%: 40% vs 33%'] },
  };
  const pLoss = {
    id: 'bk_r1', agentId: 'basket', sport: 'B', league: 'NBA', market: 'h2h', side: 'home',
    home: 'Lakers', away: 'Suns', odd: 1.60, pBase: 0.58, pModel: 0.62, fundScore: 64,
    stake: 8, pnl: -8, status: 'RED', settledAt: now,
    scouting: { pillars: { form: 0.02, off: -0.02, def: 0, home: 0, inj: 0, h2hRest: 0 }, reasons: ['Forma U5'] },
  };
  const shadow = [
    { key: 'nba_s1:h2h:home:', sport: 'B', league: 'NBA', market: 'h2h', side: 'home', odd: 1.7, pBase: 0.56, pModel: 0.56, ev: -0.04, status: 'GREEN' },
    { key: 'epl_s1:h2h:home:', sport: 'F', league: 'EPL', market: 'h2h', side: 'home', odd: 1.8, pBase: 0.54, pModel: 0.54, ev: -0.02, status: 'GREEN' },
  ];
  reviewAllAgents(st, { picks: [pWin, pLoss], tickets: [] }, [pWin, pLoss], now, { shadow });
  assert.ok(bk.brain.pillarWeights.off > startOff, 'gradiente deve reforçar off após GREEN com off+ e RED com off-');
  assert.equal(bk.brain.ownEvalCount, 2);
  assert.equal(bk.brain.shadowEvalCount, 1, 'Basket só observa shadow de Basquetebol');
  assert.equal(bk.bankCurrent, 97.2, 'shadow learning nunca mexe na banca');
  assert.ok(bk.brain.episodicMemory.length >= 1, 'RED inesperado ou GREEN forte cria memória episódica');

  // Reexecutar não duplica treino (deduplicado via trainedIds)
  reviewAllAgents(st, { picks: [pWin, pLoss], tickets: [] }, [], now + 5000, { shadow });
  assert.equal(bk.brain.ownEvalCount, 2);
  assert.equal(bk.brain.shadowEvalCount, 1);

  // NBA spreads extraídos automaticamente
  const nbaEv = [{
    id: 'nba1', sport_key: 'basketball_nba', sport_title: 'NBA', home_team: 'Boston Celtics', away_team: 'Miami Heat', commence_time: future,
    bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [
      { key: 'h2h', outcomes: [{ name: 'Boston Celtics', price: 1.45 }, { name: 'Miami Heat', price: 2.95 }] },
      { key: 'spreads', outcomes: [{ name: 'Boston Celtics', price: 1.91, point: -5.5 }, { name: 'Miami Heat', price: 1.91, point: 5.5 }] },
    ] }],
  }];
  const cands = extractCandidateLegs(nbaEv, { buckets: {} });
  assert.ok(cands.some((c) => c.market === 'spreads' && c.line === -5.5));
  const merit = computeAgentMerit(bk);
  assert.ok(merit >= 0.75 && merit <= 1.50);
});

test('contexto futebol: sgTeamMatch sem colisões, ordem mais recente, score de derrotas e estrela lesionada', () => {
  // Colisões perigosas bloqueadas
  assert.ok(!sgTeamMatch('Manchester United', 'Manchester City'));
  assert.ok(!sgTeamMatch('Manchester United', 'West Ham United'));
  assert.ok(!sgTeamMatch('Hull City', 'Manchester City'));
  assert.ok(!sgTeamMatch('Sheffield United', 'Manchester United'));
  // Matches reais permitidos
  assert.ok(sgTeamMatch('Tottenham Hotspur', 'Tottenham'));
  assert.ok(sgTeamMatch('Man Utd', 'Manchester United'));
  assert.ok(sgTeamMatch('Man City', 'Manchester City'));
  assert.ok(sgTeamMatch('Arsenal', 'Arsenal'));

  // Ordenação decrescente (mais recente primeiro)
  const sorted = sortLastFiveNewest([
    { id: 'old', gameDate: '2026-12-02T20:00Z' },
    { id: 'new', gameDate: '2026-12-20T16:30Z' },
    { id: 'mid', gameDate: '2026-12-09T20:00Z' },
  ]);
  assert.deepEqual(sorted.map((x) => x.id), ['new', 'mid', 'old']);

  // Normalização de score em derrota (ex.: 4-2 com L -> 2-4 na perspetiva da equipa)
  assert.deepEqual(normalizeMatchScore({ gameResult: 'L', score: '4-2' }), { myG: 2, opG: 4, score: '2-4', gr: 'L' });
  assert.deepEqual(normalizeMatchScore({ gameResult: 'W', score: '3-2' }), { myG: 3, opG: 2, score: '3-2', gr: 'W' });

  // Estrela lesionada (ex.: Bukayo Saka 7j · 3G / 596 min) deve ser impacto alto!
  const saka = classifySoccerInjury({ gp: 7, goals: 3, assists: 0, minutes: 596, pos: 'F', status: 'Out' });
  assert.equal(saka.impact, 'alto');
  assert.equal(saka.role, 'Estrela / Titular-chave');
  assert.equal(saka.impactPts, 2.4);
  const imp = summarizeInjuryImpact([{ name: 'Bukayo Saka', status: 'Out', statSummary: '596 min · 3G · 0A', ...saka }]);
  assert.equal(imp.level, 'alto', '1 estrela OUT deve ter impacto alto');

  // Merge de diário no mesmo dia não deve duplicar linhas dinâmicas (Calibração / Brier IA / CLV médio)
  const now = Date.now();
  const st = createEmptyAgentsState();
  const ag = st.agents[0];
  reviewAllAgents(st, { picks: [], tickets: [] }, [], now);
  reviewAllAgents(st, { picks: [], tickets: [] }, [], now + 60000);
  const dynCnt = ag.journal[0].lessons.filter((l) => /apostas resolvidas nos últimos 30 dias/i.test(l)).length;
  assert.equal(dynCnt, 1, 'não deve duplicar linhas dinâmicas no mesmo dia');
});

test('splits reais da época inteira (schedule) e standings ESPN', () => {
  const sched = {
    events: [
      { competitions: [{ status: { type: { completed: true } }, competitors: [{ id: '1', homeAway: 'home', score: { value: 2 } }, { id: '2', homeAway: 'away', score: { value: 0 } }] }] },
      { competitions: [{ status: { type: { completed: true } }, competitors: [{ id: '1', homeAway: 'home', score: { value: 1 } }, { id: '3', homeAway: 'away', score: { value: 1 } }] }] },
      { competitions: [{ status: { type: { completed: true } }, competitors: [{ id: '1', homeAway: 'away', score: { value: 3 } }, { id: '4', homeAway: 'home', score: { value: 1 } }] }] },
      { competitions: [{ status: { type: { completed: true } }, competitors: [{ id: '1', homeAway: 'away', score: { value: 0 } }, { id: '5', homeAway: 'home', score: { value: 2 } }] }] },
    ],
  };
  assert.deepEqual(computeSeasonSplitsFromSchedule(sched, '1'), { homeSplit: '1-1-0', awaySplit: '1-0-1' });
  const rows = extractStandingsEntries({
    children: [{ standings: { entries: [{ team: { displayName: 'Arsenal' }, stats: [{ name: 'rank', value: 1 }, { name: 'points', value: 37 }, { name: 'wins', value: 11 }, { name: 'ties', value: 4 }, { name: 'losses', value: 1 }, { name: 'overall', displayValue: '11-4-1' }] }] } }],
  }, false);
  assert.equal(rows[0].team, 'Arsenal');
  assert.equal(rows[0].pts, 37);
  assert.equal(rows[0].overall, '11-4-1');
});

test('ESPN_MAP cobre Champions League e Europa League', () => {
  assert.deepEqual(ESPN_MAP.soccer_uefa_champs_league, ['soccer/uefa.champions']);
  assert.deepEqual(ESPN_MAP.soccer_uefa_europa_league, ['soccer/uefa.europa']);
});
