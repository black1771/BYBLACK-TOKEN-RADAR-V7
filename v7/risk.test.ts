import assert from 'node:assert/strict';
import test from 'node:test';
import type { BoardRow } from '../anchored/lib/model.ts';
import { reviewSignals } from './risk.ts';

const row = {
  implied_value_usd: 100,
  change_7d: 0,
  age_days: 0,
  chains: [' '],
  evidence: { risk_score: 40, peer_count: 2 },
} as BoardRow;

test('review flags separate scenario downside, evidence and observed risk', () => {
  assert.deepEqual(reviewSignals(row, 20, 250), {
    downside_percent: 80,
    upside_multiple: 2.5,
    observed_field_count: 2,
    observed_field_total: 3,
    elevated_risk: true,
    limited_category_peers: true,
    incomplete_snapshot: true,
  });
  const withPeers = { ...row, chains: ['Base'], evidence: { ...row.evidence, peer_count: 3, risk_score: 39 } };
  const signals = reviewSignals(withPeers, 100, 100);
  assert.equal(signals.observed_field_count, 3);
  assert.equal(signals.downside_percent, 0);
  assert.equal(signals.incomplete_snapshot, false);
  assert.equal(signals.elevated_risk, false);
  assert.equal(signals.limited_category_peers, false);
});
