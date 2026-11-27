import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSnapshot } from '../anchored/lib/model.ts';
import { buildV7 } from '../v7/radar.ts';
import { eligible, families, fit, quantile, validate, type Peer, type RobustVariant } from '../v7/validation.ts';

const input = process.argv[2];
if (!input) throw new Error('Usage: node experiments/stage3.ts <snapshot.json>');
const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
const peers = snapshot.protocols.filter(eligible).sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
const groups = families(peers);
const variants: RobustVariant[] = ['baseline', 'leverage', 'local-peers', 'strong-shrink', 'median-slope'];
const formula = 'robust-size-momentum-age';
const categories = ['Lending', 'Canonical Bridge'];
const baseline = buildV7(snapshot).board;
const peersByTvl = [...peers].sort((a, b) => a.tvl_usd - b.tvl_usd);
const smallest = new Set(peersByTvl.slice(0, 5).map(row => row.slug));
const largest = new Set(peersByTvl.slice(-5).map(row => row.slug));
const stresses = [
  { name: '100x TVL in smallest five peers', mutate: (row: Peer) => smallest.has(row.slug) ? { ...row, tvl_usd: row.tvl_usd * 100 } : row },
  { name: '100x market cap in largest five peers', mutate: (row: Peer) => largest.has(row.slug) ? { ...row, mcap_usd: row.mcap_usd * 100 } : row },
];
const slugOrder = new Map(baseline.map((row, i) => [row.slug, i]));
const logError = (row: Peer, predict: (row: Peer) => number) => Math.log(row.mcap_usd) - Math.log(predict(row));
const train = (rows: Peer[], variant: RobustVariant) => fit(formula, rows, snapshot.as_of, variant);

function scores(errors: { error: number; bounds: number[] }[]) {
  let covered = 0;
  let width = 0;
  let intervalScore = 0;
  for (const { error, bounds: [low, high] } of errors) {
    width += high! - low!;
    intervalScore += high! - low! + 10 * Math.max(0, low! - error, error - high!);
    if (error >= low! && error <= high!) covered++;
  }
  const n = errors.length;
  return { n, coverage: covered / n, mean_log_width: width / n, mean_interval_score: intervalScore / n };
}

function run(variant: RobustVariant) {
  const oof = [];
  for (let fold = 0; fold < 5; fold++) {
    const training = groups.filter((_, i) => i % 5 !== fold);
    const test = groups.filter((_, i) => i % 5 === fold).flat();
    const calibration = [];
    for (let inner = 0; inner < 5; inner++) {
      const predict = train(training.filter((_, i) => i % 5 !== inner).flat(), variant);
      for (const row of training.filter((_, i) => i % 5 === inner).flat()) {
        calibration.push({ category: row.category, error: logError(row, predict) });
      }
    }
    const residuals = calibration.map(row => row.error);
    const old = [Math.min(0, quantile(residuals, 0.1)), Math.max(0, quantile(residuals, 0.9))];
    const center = quantile(residuals, 0.5);
    const globalScale = Math.max(0.1, quantile(residuals.map(error => Math.abs(error - center)), 0.5));
    const scales = new Map<string | null, number>();
    for (const category of new Set(calibration.map(row => row.category))) {
      const local = calibration.filter(row => row.category === category).map(row => Math.abs(row.error - center));
      scales.set(category, (local.length * quantile(local, 0.5) + 8 * globalScale) / (local.length + 8));
    }
    const scale = (category: string | null) => scales.get(category) ?? globalScale;
    const conformalScores = calibration.map(row => Math.abs(row.error - center) / scale(row.category)).sort((a, b) => a - b);
    const radius = conformalScores[Math.ceil((conformalScores.length + 1) * 0.8) - 1]!;
    assert.ok(Number.isFinite(radius));
    const predict = train(training.flat(), variant);
    for (const row of test) {
      const halfWidth = radius * scale(row.category);
      const calibrated = [Math.min(0, center - halfWidth), Math.max(0, center + halfWidth)];
      oof.push({ category: row.category, error: logError(row, predict), old, calibrated });
    }
  }
  const summary = (subset: typeof oof) => ({
    median_absolute_log_error: quantile(subset.map(row => Math.abs(row.error)), 0.5),
    old: scores(subset.map(row => ({ error: row.error, bounds: row.old }))),
    calibrated: scores(subset.map(row => ({ error: row.error, bounds: row.calibrated }))),
  });
  const ranked = (rows: Peer[]) => {
    const predict = fit(formula, rows, snapshot.as_of, variant);
    return baseline.map(row => ({ slug: row.slug, value: Math.round(predict(row)) }))
      .sort((a, b) => b.value - a.value || slugOrder.get(a.slug)! - slugOrder.get(b.slug)!);
  };
  const clean = ranked(peers);
  const ranks = new Map(clean.map((row, i) => [row.slug, i]));
  const top = new Set(clean.slice(0, 10).map(row => row.slug));
  return {
    variant, overall: summary(oof),
    categories: Object.fromEntries(categories.map(category => [category, summary(oof.filter(row => row.category === category))])),
    stress: stresses.map(({ name, mutate }) => {
      const changed = ranked(peers.map(mutate));
      const deltas = changed.map((row, i) => i - ranks.get(row.slug)!);
      const n = changed.length;
      return {
        name, top10_overlap: changed.slice(0, 10).filter(row => top.has(row.slug)).length,
        spearman: 1 - 6 * deltas.reduce((sum, delta) => sum + delta ** 2, 0) / (n * (n ** 2 - 1)),
        max_shift: Math.max(...deltas.map(Math.abs)),
      };
    }),
  };
}

assert.ok(groups.length >= 25);
console.log(JSON.stringify({ production: validate(snapshot).report, experiments: variants.map(run) }, null, 2));
