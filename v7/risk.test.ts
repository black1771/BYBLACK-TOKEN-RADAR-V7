import assert from 'node:assert/strict';
import test from 'node:test';
import type { BoardRow } from '../anchored/lib/model.ts';
import { reviewSignals, summarizeReviewSignals } from './risk.ts';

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

test('reviewSignals rejects invalid valuation bounds and non-finite snapshot fields', () => {
  assert.throws(() => reviewSignals({ ...row, implied_value_usd: 0 }, 10, 100), RangeError);
  assert.throws(() => reviewSignals(row, 0, 100), RangeError);
  assert.throws(() => reviewSignals(row, 150, 200), RangeError);
  assert.throws(() => reviewSignals(row, 50, 90), RangeError);

  const nonFiniteFields = { ...row, change_7d: Number.NaN, age_days: -1, chains: ['Base'] };
  const signals = reviewSignals(nonFiniteFields, 50, 200);
  assert.equal(signals.observed_field_count, 1);
  assert.equal(signals.incomplete_snapshot, true);
});

test('summarizeReviewSignals aggregates counts and extreme bounds', () => {
  const a = reviewSignals(row, 20, 250);
  const b = reviewSignals(
    { ...row, chains: ['Base'], evidence: { ...row.evidence, peer_count: 5, risk_score: 15 } },
    80,
    120,
  );
  assert.deepEqual(summarizeReviewSignals([a, b]), {
    total_rows: 2,
    elevated_risk_count: 1,
    limited_category_peers_count: 1,
    incomplete_snapshot_count: 1,
    max_downside_percent: 80,
    max_upside_multiple: 2.5,
  });
  assert.deepEqual(summarizeReviewSignals([]), {
    total_rows: 0,
    elevated_risk_count: 0,
    limited_category_peers_count: 0,
    incomplete_snapshot_count: 0,
    max_downside_percent: 0,
    max_upside_multiple: 0,
  });
});
