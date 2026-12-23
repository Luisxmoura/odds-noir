import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeOutcome as g, namesMatch as n } from './fetch_odds.mjs';
import { createEmptyAgentsState, selectAgentPicks, reviewAllAgents } from './agents.mjs';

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
