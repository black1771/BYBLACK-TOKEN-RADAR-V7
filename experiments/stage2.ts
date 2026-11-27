import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardIssue, parseSnapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';
import { buildV7 } from '../v7/radar.ts';
import { quantile, validate, type HeldOutPeer } from '../v7/validation.ts';

const input = process.argv[2];
if (!input) throw new Error('Usage: node experiments/stage2.ts <snapshot.json>');
const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
const heldOut: HeldOutPeer[] = [];
const { report } = validate(snapshot, row => heldOut.push(row));
assert.equal(heldOut.length, report.peer_count);
assert.equal(new Set(heldOut.map(row => row.slug)).size, heldOut.length);
assert.ok(report.nested);

const byCategory = new Map<string | null, HeldOutPeer[]>();
for (const row of heldOut) {
  const group = byCategory.get(row.category) ?? [];
  group.push(row);
  byCategory.set(row.category, group);
}
const categories = [...byCategory.entries()].map(([category, group]) => ({
  category, n: group.length,
  reference: quantile(group.map(row => Math.abs(row.referenceLogError)), 0.5),
  v7: quantile(group.map(row => Math.abs(row.logError)), 0.5),
  signed_log_residual: quantile(group.map(row => row.logError), 0.5),
  range_coverage: group.filter(row => row.covered).length / group.length,
})).sort((a, b) => b.n - a.n || (a.category ?? '').localeCompare(b.category ?? '', 'en'));

const baseline = buildV7(snapshot).board;
const baselinePeers = new Set(heldOut.map(row => row.slug));
const peers = snapshot.protocols.filter(row => baselinePeers.has(row.slug));
const bySize = [...peers].sort((a, b) => b.tvl_usd - a.tvl_usd);
const smallest = [...peers].sort((a, b) => a.tvl_usd - b.tvl_usd);
const large = new Set(bySize.slice(0, 5).map(row => row.slug));
const small = new Set(smallest.slice(0, 5).map(row => row.slug));
const baselineRanks = new Map(baseline.map(row => [row.slug, row]));
const top10 = new Set(baseline.slice(0, 10).map(row => row.slug));

function stress(name: string, mutate: (row: SnapshotProtocol) => SnapshotProtocol | null) {
  const protocols = snapshot.protocols.flatMap(row => {
    const updated = mutate(row);
    return updated ? [updated] : [];
  });
  const changed = { ...snapshot, protocols };
  const { board, radar } = buildV7(changed);
  assert.equal(boardIssue(board, changed), null);
  assert.deepEqual(board.map(row => row.slug).sort(), [...baselineRanks.keys()].sort());
  const deltas = board.map(row => row.rank - baselineRanks.get(row.slug)!.rank);
  const logMoves = board.map(row => Math.abs(Math.log(row.implied_value_usd / baselineRanks.get(row.slug)!.implied_value_usd)));
  const n = board.length;
  return {
    name, selected: radar.validation.selected,
    top10_overlap: board.slice(0, 10).filter(row => top10.has(row.slug)).length,
    rank_spearman: 1 - 6 * deltas.reduce((s, d) => s + d * d, 0) / (n * (n * n - 1)),
    rank_displacement_p90: quantile(deltas.map(Math.abs), 0.9),
    rank_displacement_max: Math.max(...deltas.map(Math.abs)),
    median_absolute_log_value_change: quantile(logMoves, 0.5),
  };
}

const scenarios = [
  stress('remove five largest-TVL peers', row => large.has(row.slug) ? null : row),
  stress('100x market cap in five largest-TVL peers', row => large.has(row.slug)
    ? { ...row, mcap_usd: row.mcap_usd! * 100 } : row),
  stress('100x TVL in five smallest-TVL peers', row => small.has(row.slug)
    ? { ...row, tvl_usd: row.tvl_usd * 100 } : row),
  stress('remove 7-day TVL change for all rows', row => ({ ...row, change_7d: null })),
  stress('remove listing dates for all rows', row => ({ ...row, listed_at: null })),
];
console.log(JSON.stringify({ snapshot_date: snapshot.as_of, validation: report, categories, scenarios }, null, 2));
