import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { isRankable, type BoardRow, type Snapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';
import { discoveryLedger } from './discovery.ts';
import { farmPlan } from './farm.ts';
import { fit, type Peer } from './validation.ts';

function protocol(slug: string, extra: Partial<SnapshotProtocol> = {}): SnapshotProtocol {
  return {
    slug, name: slug, category: 'Lending', chains: ['Base'], tvl_usd: 10_000_000,
    change_7d: null, mcap_usd: null, listed_at: null, gecko_id: null, symbol: null,
    ...extra,
  };
}

test('candidate accounting preserves mandatory coverage and differentiates threshold exclusions', () => {
  const protocols = [
    protocol('required', { tvl_usd: 50_000_000 }),
    protocol('early'),
    protocol('threshold', { tvl_usd: 50_000_000, category: 'Liquid Staking' }),
    protocol('version', { name: 'Product v2' }),
    protocol('live', { mcap_usd: 5_000_000 }),
    protocol('token-identifier-only', { symbol: 'RECORD' }),
    protocol('below-cap'),
  ];
  const snapshot: Snapshot = {
    as_of: '2026-11-14', source: 'fixture', floor_usd: 50_000_000, protocols, watchlist: ['required'],
  };
  const board = [{ slug: 'required', rank: 1 }, { slug: 'early', rank: 2 }] as BoardRow[];
  const ledger = discoveryLedger(snapshot, board);
  assert.deepEqual(ledger.map(row => row.status), [
    'watchlist', 'ranked', 'threshold-review', 'excluded', 'live', 'token-recorded', 'excluded',
  ]);
  assert.equal(ledger[2]?.rank, null);
  assert.ok(isRankable(protocols[2]!));
  assert.match(ledger[2]?.review ?? '', /receipt/);
  assert.ok(ledger.every(row => row.launch_probability === null && row.reason));
});

test('farm paths use recorded networks and articulate differentiated exit conditions', () => {
  const lending = farmPlan(protocol('Lending A'));
  const noNetwork = farmPlan(protocol('Prediction A', { category: 'Prediction Market', chains: [] }));
  assert.match(lending.first_step, /supply market.*Lending A/);
  assert.match(lending.deployment, /Base/);
  assert.match(lending.exit_condition, /withdrawn/);
  assert.match(noNetwork.exit_condition, /resolution/);
  assert.match(noNetwork.opportunity, /Verify deployment/);
  for (const plan of [lending, noNetwork]) {
    assert.equal(plan.mainnet_cost_usd, null);
    assert.equal(plan.campaign_status, 'unknown');
    assert.ok(plan.steps.every(step => step.length >= 20 && step.length <= 600 && /Cost:.+Time:/.test(step)));
  }
});

test('model explanation multiplies to the unchanged fitted value and distinguishes unknown age', () => {
  const rows: Peer[] = Array.from({ length: 12 }, (_, i) => ({
    ...protocol('peer-' + i, { tvl_usd: (i + 2) * 5_000_000 }),
    mcap_usd: (i + 2) * 1_750_000, symbol: 'P' + i,
  }));
  const target = protocol('Target', { change_7d: 30 });
  const predict = fit('robust-size-momentum-age', rows, '2026-11-14');
  const factors = predict.explain(target);
  const reconstructed = factors.size_value * factors.category_multiplier * factors.momentum_multiplier * factors.age_multiplier;
  assert.ok(Math.abs(reconstructed / predict(target) - 1) < 1e-12);
  assert.equal(factors.age_multiplier, 1);
  assert.equal(factors.momentum_multiplier, 1.06);
});

type Input = { capital: number; fees: number; minutes: number; hourly: number; reward: number; lossPercent: number };
type Output = { noReward: number; stressNet: number; noRewardStress: number; breakEven: number; breakEvenNoLoss: number };
const window = {} as { RadarScenario: { calculate(input: Input): Output | null } };
runInNewContext(readFileSync(new URL('../dashboard/scenario.js', import.meta.url), 'utf8'), { window });
const example = { capital: 1000, fees: 10, minutes: 60, hourly: 20, reward: 50, lossPercent: 10 };
const calculate = window.RadarScenario.calculate;

test('farm calculations include fees and time once with a separate capital loss scenario', () => {
  const outcome = calculate(example);
  assert.equal(outcome?.noReward, -30);
  assert.equal(outcome?.stressNet, -80);
  assert.equal(outcome?.noRewardStress, -130);
  assert.equal(outcome?.breakEven, 130);
  assert.equal(outcome?.breakEvenNoLoss, 30);
  assert.equal(calculate({ ...example, reward: 130 })?.stressNet, 0);
});

test('missing or invalid scenario inputs remain unknown', () => {
  for (const lossPercent of [NaN, -1, 101, Infinity]) assert.equal(calculate({ ...example, lossPercent }), null);
  assert.equal(calculate({ ...example, fees: NaN }), null);
  assert.equal(calculate({ capital: 0, fees: 0, minutes: 0, hourly: 0, reward: 0, lossPercent: 0 })?.noReward, 0);
});
