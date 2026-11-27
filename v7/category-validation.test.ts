import assert from 'node:assert/strict';
import test from 'node:test';
import type { Snapshot, SnapshotProtocol } from '../anchored/lib/model.ts';
import { evaluateCategoryModels, fitCategoryModels } from './category-validation.ts';
import type { Peer } from './validation.ts';

function example(i: number, category = 'Lending'): Peer {
  const tvl = 5_000_000 + i * 1_000_000;
  return {
    slug: 'example-' + i, name: 'Example ' + i, category, chains: [i % 2 ? 'Base' : 'Ethereum'],
    tvl_usd: tvl, mcap_usd: tvl * (i % 3 + 1), change_7d: 0,
    listed_at: null, gecko_id: 'example-' + i, symbol: null,
  };
}

test('category corrections are bounded and gated by target category and peer support', () => {
  const peers = Array.from({ length: 20 }, (_, i) => [example(i)]);
  const date = '2026-11-14';
  const fitted = fitCategoryModels(peers, date);
  const unseen = example(35);
  const base = fitted.predict('baseline', unseen);
  for (const method of ['bias', 'size', 'chain'] as const) {
    const adjusted = fitted.predict(method, unseen);
    assert.ok(adjusted >= base / 2 && adjusted <= base * 2);
    const other = { ...unseen, category: 'RWA' };
    assert.equal(fitted.predict(method, other), fitted.predict('baseline', other));
  }
  const sparse = fitCategoryModels(peers.slice(0, 4), date);
  assert.equal(sparse.predict('bias', unseen), sparse.predict('baseline', unseen));
});

test('outer evaluation counts each peer family observation exactly once', () => {
  const protocols: SnapshotProtocol[] = Array.from({ length: 30 }, (_, i) =>
    example(i, i < 10 ? 'Lending' : i < 18 ? 'Canonical Bridge' : 'RWA'));
  const snapshot: Snapshot = {
    as_of: '2026-11-14', source: 'synthetic', floor_usd: 50_000_000, protocols, watchlist: [],
  };
  const report = evaluateCategoryModels(snapshot);
  assert.equal(report.Lending?.n, 10);
  assert.equal(report['Canonical Bridge']?.n, 8);
  assert.equal(report.Lending?.outer_fold_selections.length, 5);
  assert.ok(Number.isFinite(report.Lending?.nested));
  assert.deepEqual(report, evaluateCategoryModels({ ...snapshot, protocols: [...protocols].reverse() }));
});
