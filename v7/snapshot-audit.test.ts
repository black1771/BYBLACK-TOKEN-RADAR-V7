import assert from 'node:assert/strict';
import test from 'node:test';
import type { Snapshot, SnapshotProtocol } from '../anchored/lib/model.ts';
import { auditSnapshotConsistency } from './snapshot-audit.ts';

function makeProtocol(slug: string, overrides: Partial<SnapshotProtocol> = {}): SnapshotProtocol {
  return {
    slug,
    name: slug,
    category: 'Lending',
    chains: ['Ethereum'],
    tvl_usd: 60_000_000,
    change_7d: 5,
    mcap_usd: null,
    listed_at: '2024-06-01',
    gecko_id: null,
    symbol: null,
    ...overrides,
  };
}

test('auditSnapshotConsistency passes a valid snapshot and computes accurate field stats', () => {
  const snapshot: Snapshot = {
    as_of: '2026-12-12',
    source: 'fixture',
    floor_usd: 50_000_000,
    watchlist: ['alpha'],
    protocols: [
      makeProtocol('alpha'),
      makeProtocol('beta', {
        tvl_usd: 10_000_000,
        category: null,
        chains: [' '],
        listed_at: null,
        change_7d: null,
      }),
      makeProtocol('gamma', {
        tvl_usd: 80_000_000,
        mcap_usd: 120_000_000,
        gecko_id: 'gamma-token',
        symbol: 'GAMMA',
      }),
    ],
  };

  const report = auditSnapshotConsistency(snapshot);
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.stats, {
    total_protocols: 3,
    watchlist_count: 1,
    pre_token_count: 2,
    live_priced_count: 1,
    missing_category_count: 1,
    missing_chain_count: 1,
    missing_age_count: 1,
    missing_growth_count: 1,
  });
});

test('auditSnapshotConsistency reports duplicate slugs, invalid dates, and watchlist violations', () => {
  const snapshot: Snapshot = {
    as_of: '2026-02-30',
    source: 'fixture',
    floor_usd: 50_000_000,
    watchlist: ['alpha', 'alpha', 'missing-slug', 'low-tvl', 'has-token'],
    protocols: [
      makeProtocol('alpha'),
      makeProtocol('alpha'),
      makeProtocol('low-tvl', { tvl_usd: 20_000_000 }),
      makeProtocol('has-token', { symbol: 'TOK', listed_at: '2025-02-29' }),
      makeProtocol('bad-mcap', { mcap_usd: -5, change_7d: Number.NaN }),
    ],
  };

  const report = auditSnapshotConsistency(snapshot);
  assert.equal(report.ok, false);
  assert.ok(report.issues.some(issue => issue.includes('invalid snapshot as_of date')));
  assert.ok(report.issues.some(issue => issue.includes('duplicate protocol slug: alpha')));
  assert.ok(report.issues.some(issue => issue.includes('duplicate watchlist slug: alpha')));
  assert.ok(report.issues.some(issue => issue.includes('watchlist names unknown protocol: missing-slug')));
  assert.ok(report.issues.some(issue => issue.includes('below floor_usd')));
  assert.ok(report.issues.some(issue => issue.includes('has recorded token fields')));
  assert.ok(report.issues.some(issue => issue.includes('invalid listed_at date')));
  assert.ok(report.issues.some(issue => issue.includes('invalid mcap_usd')));
  assert.ok(report.issues.some(issue => issue.includes('non-finite change_7d')));
});
