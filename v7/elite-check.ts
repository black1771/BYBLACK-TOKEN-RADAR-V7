import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSnapshot } from '../anchored/lib/model.ts';
import { buildV7 } from './radar.ts';
import { checkPackage } from './package-check.ts';

const [input, output, baseline] = process.argv.slice(2);
if (!input || !output || !baseline) throw new Error('Usage: node v7/elite-check.ts <snapshot.json> <elite-output> <baseline-board.json>');
const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
const { board, radar } = buildV7(snapshot);
const old = JSON.parse(readFileSync(baseline, 'utf8')) as { rows: typeof board };
const core = (rows: typeof board) => rows.map(row => ({
  slug: row.slug, rank: row.rank, implied_value_usd: row.implied_value_usd, range: row.valuation,
}));
assert.deepEqual(core(board), core(old.rows));
assert.equal(radar.discovery.length, snapshot.protocols.length);
assert.equal(new Set(radar.discovery.map(row => row.slug)).size, snapshot.protocols.length);
assert.equal(radar.discovery.filter(row => row.status === 'watchlist').length, snapshot.watchlist.length);
assert.ok(radar.discovery.every(row => row.reason && row.launch_probability === null));
const reviews = radar.discovery.filter(row => row.status === 'threshold-review');
assert.ok(reviews.every(row => row.rank === null && row.review));
assert.ok(board.every(row => row.farm.campaign_status === 'unknown' && row.farm.mainnet_cost_usd === null));
const distinctPlans = new Set(board.map(row => row.farm_steps.join('\n'))).size;
assert.equal(distinctPlans, board.length);
const written = JSON.parse(readFileSync(join(output, 'board.json'), 'utf8'));
assert.deepEqual(written.rows, board);
assert.equal(checkPackage(input, output), board.length);
console.log(JSON.stringify({
  records: radar.discovery.length,
  decisions: Object.fromEntries([...new Set(radar.discovery.map(row => row.status))].map(status =>
    [status, radar.discovery.filter(row => row.status === status).length])),
  ranked: board.length, watchlist: snapshot.watchlist.length, threshold_reviews: reviews.length,
  distinct_farm_plans: distinctPlans, baseline_values_ranks_and_ranges_match: true,
}, null, 2));
