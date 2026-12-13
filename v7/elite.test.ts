import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildBoard, EARLY_ROWS, isRankable, type BoardRow, type Snapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';
import { discoveryLedger, summarizeDiscovery } from './discovery.ts';
import { farmPlan, summarizeFarmPlans } from './farm.ts';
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
    protocol('below-cap', { category: 'CEX' }),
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
  assert.match(ledger[2]?.candidate_review ?? '', /Review whether this staking/);
  assert.deepEqual(ledger[1]?.early_selection, {
    pool_position: 1, pool_size: 1, limit: EARLY_ROWS, cutoff_tvl_usd: 10_000_000, selected: true,
  });
  assert.equal(ledger[2]?.early_selection, null);
  assert.ok(ledger.every(row => row.launch_probability === null && row.reason));
  const conflictSnapshot = {
    ...snapshot, protocols: [protocol('usdd', { name: 'USDD', category: 'CDP' })], watchlist: [],
  };
  const conflict = discoveryLedger(conflictSnapshot, buildBoard(conflictSnapshot));
  assert.equal(conflict[0]?.token_evidence_review?.status, 'token-record conflict');
  assert.match(conflict[0]?.token_evidence_review?.note ?? '', /row has no token fields/);
});

test('early board and discovery ledger share the same stable TVL cutoff and slug tie-break', () => {
  const candidates = Array.from({ length: EARLY_ROWS + 2 }, (_, index) =>
    protocol('early-' + String(index).padStart(3, '0')));
  const required = protocol('required-watchlist', { tvl_usd: 50_000_000 });
  const snapshot: Snapshot = {
    as_of: '2026-11-14', source: 'fixture', floor_usd: 50_000_000,
    protocols: [required, ...candidates].reverse(), watchlist: [required.slug],
  };
  const board = buildBoard(snapshot);
  const ledger = discoveryLedger(snapshot, board);
  const bySlug = new Map(ledger.map(row => [row.slug, row]));
  assert.equal(board.length, EARLY_ROWS + 1);
  assert.deepEqual(bySlug.get('early-159')?.early_selection, {
    pool_position: EARLY_ROWS, pool_size: EARLY_ROWS + 2, limit: EARLY_ROWS,
    cutoff_tvl_usd: 10_000_000, selected: true,
  });
  assert.deepEqual(bySlug.get('early-160')?.early_selection, {
    pool_position: EARLY_ROWS + 1, pool_size: EARLY_ROWS + 2, limit: EARLY_ROWS,
    cutoff_tvl_usd: 10_000_000, selected: false,
  });
  assert.match(bySlug.get('early-160')?.reason ?? '', /position 161.*top 160/);
  assert.equal(bySlug.get('early-161')?.early_selection?.selected, false);
});

test('early candidates retain below-watchlist subjects and flag uncertain product relationships', () => {
  const reviewCandidates = [
    protocol('liquid-staking', { category: 'Liquid Staking' }),
    protocol('liquid-restaking', { category: 'Liquid Restaking' }),
    protocol('restaked-btc', { name: 'Bitcoin product', category: 'Restaked BTC' }),
    protocol('staking-product', { name: 'Example Staking' }),
    protocol('exchange-prefix', { name: 'Binance Alpha Pools' }),
  ];
  assert.ok(reviewCandidates.every(row => isRankable(row)));
  assert.ok(reviewCandidates.every(row => {
    const snapshot: Snapshot = {
      as_of: '2026-11-14', source: 'fixture', floor_usd: 50_000_000,
      protocols: [row], watchlist: [],
    };
    return discoveryLedger(snapshot, buildBoard(snapshot)).at(0)?.candidate_review;
  }));
  assert.ok(!isRankable(protocol('wrapped-product', { name: 'Coinbase Wrapped Something' })));
  assert.ok(isRankable(protocol('independent-lending')));
  // The mandatory watchlist is still retained by buildBoard independently of early filters.
  assert.ok(isRankable(protocol('ordinary-pool')));
});

test('discovery rejects duplicate identities, duplicate ranks and unselected board rows', () => {
  const required = protocol('required', { tvl_usd: 50_000_000 });
  const candidates = Array.from({ length: EARLY_ROWS + 1 }, (_, index) =>
    protocol('early-' + String(index).padStart(3, '0')));
  const snapshot: Snapshot = {
    as_of: '2026-11-14', source: 'fixture', floor_usd: 50_000_000,
    protocols: [required, ...candidates], watchlist: [required.slug],
  };
  const board = buildBoard(snapshot);

  assert.throws(() => discoveryLedger({ ...snapshot, protocols: [...snapshot.protocols, required] }, board), /repeats protocol required/);
  assert.throws(() => discoveryLedger({ ...snapshot, watchlist: [required.slug, required.slug] }, board), /repeats a watchlist slug/);
  assert.throws(() => discoveryLedger(snapshot, [...board, board[0]!]), /repeats protocol/);
  assert.throws(() => discoveryLedger(snapshot, board.map(row => ({ ...row, rank: 1 }))), /repeats rank/);
  assert.throws(() => discoveryLedger(snapshot, board.slice(0, -1)), /expected 161.*missing/);
  assert.throws(() => discoveryLedger(snapshot, [...board, {
    ...candidates[EARLY_ROWS]!, rank: board.length + 1,
  } as BoardRow]), /ranks unselected protocol early-160/);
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

test('researched farm plans give protocol-specific actions and disclose snapshot conflicts', () => {
  const steakhouse = farmPlan(protocol('steakhouse-financial', { name: 'Steakhouse Financial', category: 'Risk Curators' }));
  const veda = farmPlan(protocol('veda', { name: 'Veda', category: 'Onchain Capital Allocator' }));
  const usdd = farmPlan(protocol('usdd', { name: 'USDD', category: 'CDP' }));
  const bittensor = farmPlan(protocol('bittensor-dtao', { name: 'Bittensor dTAO', category: 'Dexs' }));

  assert.ok(steakhouse.research);
  assert.ok(veda.research);
  assert.ok(usdd.research);
  assert.ok(bittensor.research);
  assert.match(steakhouse.steps[0]!, /owner, timelock, guardian and veto/);
  assert.match(veda.steps[1]!, /vault-share token address/);
  assert.match(veda.research.note, /receipt tokens/);
  assert.equal(usdd.research.status, 'token-record conflict');
  assert.match(usdd.research.note, /identity\/data conflict/);
  assert.equal(bittensor.research.status, 'token-record conflict');
  assert.match(bittensor.research.note, /subnet alpha tokens/);
  for (const plan of [steakhouse, veda, usdd, bittensor]) {
    assert.ok(plan.research);
    assert.equal(plan.research.checked_on, '2026-12-12');
    assert.ok(plan.research.sources.every(source =>
      source.url.startsWith('https://') && source.label.length > 8 && source.supports.length > 30));
    assert.ok(plan.steps.every(step => /Cost: \$0\. Time:/.test(step) && step.length <= 600));
  }
  assert.match(steakhouse.research.sources[0]!.supports, /7-day action timelock/);
  assert.match(veda.research.sources[1]!.supports, /interests in vault assets/);
  assert.match(usdd.research.sources[0]!.supports, /minting, payback and collateral withdrawal/);
  assert.match(bittensor.research.sources[0]!.supports, /dTAO upgrade/);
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

test('farmPlan deduplicates case-variant chains and summarizeFarmPlans aggregates metrics', () => {
  const deduped = farmPlan(protocol('chain-dedup', {
    chains: ['Ethereum', ' ethereum ', 'Arbitrum', 'ARBITRUM', 'Base', 'Optimism'],
  }));
  assert.match(deduped.deployment, /Recorded networks: Ethereum, Arbitrum, Base and others\./);

  const noChain = farmPlan(protocol('no-chain-proto', { chains: ['   '] }));
  const researched = farmPlan(protocol('usdd', { name: 'USDD', chains: ['Tron'] }));
  const summary = summarizeFarmPlans([deduped, noChain, researched]);
  assert.deepEqual(summary, {
    total: 3,
    researched_count: 1,
    conflict_count: 1,
    recorded_network_count: 2,
    verify_deployment_count: 1,
  });
});

test('summarizeDiscovery accounts for every status and review annotation', () => {
  const protocols = [
    protocol('watch-item', { tvl_usd: 80_000_000 }),
    protocol('early-item', { tvl_usd: 20_000_000 }),
    protocol('veda', { name: 'Veda', tvl_usd: 15_000_000 }),
    protocol('live-item', { tvl_usd: 90_000_000, mcap_usd: 200_000_000, gecko_id: 'live', symbol: 'LIVE' }),
    protocol('token-only', { tvl_usd: 70_000_000, mcap_usd: null, symbol: 'TOK' }),
    protocol('cex-venue', { name: 'CEX Venue', tvl_usd: 65_000_000, category: 'CEX' }),
    protocol('review-item', { name: 'Binance Staking', tvl_usd: 60_000_000, category: 'Liquid Staking' }),
  ];
  const snapshot: Snapshot = {
    as_of: '2026-12-12',
    source: 'https://example.invalid/protocols',
    floor_usd: 50_000_000,
    watchlist: ['watch-item'],
    protocols,
  };
  const board = [
    { slug: 'watch-item', rank: 1 },
    { slug: 'early-item', rank: 2 },
    { slug: 'veda', rank: 3 },
  ] as BoardRow[];
  const ledger = discoveryLedger(snapshot, board);
  const summary = summarizeDiscovery(ledger);
  assert.deepEqual(summary, {
    total: 7,
    by_status: {
      watchlist: 1,
      ranked: 2,
      live: 1,
      'token-recorded': 1,
      'threshold-review': 1,
      excluded: 1,
    },
    candidate_review_count: 1,
    token_evidence_review_count: 1,
  });
});
