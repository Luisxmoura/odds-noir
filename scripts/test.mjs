import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeOutcome as g, namesMatch as n } from './fetch_odds.mjs';
test('liquidação', () => {
  assert.equal(g({ market: 'h2h', side: 'home' }, 2, 1), 'GREEN');
  assert.equal(g({ market: 'h2h', side: 'away' }, 2, 1), 'RED');
  assert.equal(g({ market: 'h2h', side: 'home' }, 1, 1), 'VOID');
  assert.equal(g({ market: 'h2h', side: 'home', threeWay: true }, 1, 1), 'RED');
  assert.equal(g({ market: 'totals', side: 'over', line: 2.5 }, 2, 1), 'GREEN');
  assert.equal(g({ sport: 'T', market: 'totals', side: 'under', line: 22.5 }, 1, 0), 'VOID');
});
test('nomes', () => {
  assert.ok(n('Tottenham Hotspur', 'Tottenham'));
  assert.ok(!n('Manchester United', 'West Ham United'));
  assert.ok(n('A. Sabalenka', 'Aryna Sabalenka', true));
});
