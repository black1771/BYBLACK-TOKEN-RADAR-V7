import assert from 'node:assert/strict';
import test from 'node:test';
import { ageDays, boardIssue, buildBoard, parseSnapshot, SnapshotError, type Snapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';
import { buildV7 } from './radar.ts';
import { validate } from './validation.ts';

function protocol(slug: string, tvl: number, cap: number | null): SnapshotProtocol {
  return {
    slug, name: slug, category: 'Lending', chains: ['Ethereum'],
    tvl_usd: tvl, mcap_usd: cap, change_7d: null, listed_at: null,
    gecko_id: cap === null ? null : slug, symbol: null,
  };
}

function fixture(peerCount: number): Snapshot {
  const peers = Array.from({ length: peerCount }, (_, i) => {
    const tvl = 5_000_000 + i * i * 1_000_000;
    return protocol('peer-' + i + '-pool', tvl, 10_000 * Math.sqrt(tvl));
  });
  const candidates = Array.from({ length: 110 }, (_, i) => protocol('early-' + i, 1_000_000 + i * 80_000, null));
  return {
    as_of: '2026-01-01', source: 'synthetic test', floor_usd: 50_000_000,
    protocols: [...peers, ...candidates], watchlist: ['early-0'],
  };
}

test('nested peer validation detects the synthetic size curve and produces deterministic valid rows', () => {
  const snapshot = fixture(50);
  const result = buildV7(snapshot);
  assert.equal(result.radar.validation.selected, 'robust-size');
  assert.ok(result.radar.validation.nested);
  assert.ok(result.radar.validation.nested.median_absolute_log_error
    < result.radar.validation.nested.reference_median_absolute_log_error);
  assert.equal(boardIssue(result.board, snapshot), null);
  assert.deepEqual(result, buildV7(snapshot));
  for (const row of result.board) {
    assert.ok(row.valuation.lower_usd <= row.implied_value_usd);
    assert.ok(row.valuation.upper_usd >= row.implied_value_usd);
    assert.ok(row.risk_indicators.some(indicator => indicator.label === 'Trading volume' && indicator.value === null));
  }
});

test('shared token and version identifiers belong to one peer family', () => {
  const snapshot = fixture(24);
  const one = protocol('shared', 50_000_000, 20_000_000);
  const two = { ...protocol('shared-v2', 50_000_000, 20_000_000), gecko_id: 'shared-token' };
  const three = { ...protocol('alias', 50_000_000, 20_000_000), gecko_id: 'shared-token' };
  snapshot.protocols.push(one, two, three);
  assert.equal(validate(snapshot).report.family_count, 25);
});

test('small peer sets retain reference rankings and use peer scenarios', () => {
  const snapshot = fixture(10);
  const result = buildV7(snapshot);
  assert.equal(result.radar.validation.selected, 'reference');
  assert.equal(result.radar.validation.nested, null);
  assert.deepEqual(
    result.board.map(row => [row.slug, row.implied_value_usd]),
    buildBoard(snapshot).map(row => [row.slug, row.implied_value_usd]),
  );
  assert.equal(result.board[0]?.valuation.interval_method, 'peer quartile scenarios');
});

test('snapshot dates reject impossible calendar dates and accept leap days', () => {
  const snapshot = (as_of: string, listed_at: string) => JSON.stringify({
    as_of,
    source: 'date validation fixture',
    floor_usd: 1,
    protocols: [{
      slug: 'date-fixture', name: 'Date fixture', category: 'Lending', chains: ['Ethereum'],
      tvl_usd: 1, change_7d: null, mcap_usd: null, listed_at, gecko_id: null, symbol: null,
    }],
    watchlist: ['date-fixture'],
  });

  assert.equal(parseSnapshot(snapshot('2024-02-29', '2020-02-29')).protocols[0]?.listed_at, '2020-02-29');
  for (const [asOf, listedAt] of [
    ['2026-02-30', '2025-01-01'],
    ['2026-01-01', '2025-02-29'],
    ['2026-13-01', '2025-01-01'],
  ]) {
    assert.throws(() => parseSnapshot(snapshot(asOf!, listedAt!)), SnapshotError);
  }
  assert.equal(ageDays('2026-02-30', '2025-01-01'), null);
});

test('negative DefiLlama market-cap sentinels normalize to unknown', () => {
  const input = JSON.stringify({
    as_of: '2026-11-14', source: 'sealed snapshot fixture', floor_usd: 1,
    protocols: [{
      slug: 'market-cap-sentinel', name: 'Market Cap Sentinel', category: 'Lending', chains: ['Ethereum'],
      tvl_usd: 1, change_7d: null, mcap_usd: -1, listed_at: null, gecko_id: 'sentinel-token', symbol: 'SENT',
    }],
    watchlist: [],
  });
  const normalized = parseSnapshot(input);
  assert.equal(normalized.protocols[0]?.mcap_usd, null);
  assert.throws(() => parseSnapshot(input.replace('"mcap_usd":-1', '"mcap_usd":1e999')), SnapshotError);
});
