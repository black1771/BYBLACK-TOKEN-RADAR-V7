import { buildComparables, assessEvidence } from '../anchored/lib/evidence.ts';
import { ageDays, impliedValue, MODEL, type Snapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';

const candidates = ['reference', 'global-multiple', 'robust-size', 'robust-size-momentum', 'robust-size-momentum-age'] as const;
type Candidate = typeof candidates[number];
interface Contribution {
  size_value: number;
  category_multiplier: number;
  momentum_multiplier: number;
  age_multiplier: number;
  size_exponent: number;
}
type Predict = ((row: SnapshotProtocol) => number) & { explain: (row: SnapshotProtocol) => Contribution };

function withExplanation(predict: (row: SnapshotProtocol) => number, explain: Predict['explain']): Predict {
  return Object.assign(predict, { explain });
}
export type Peer = SnapshotProtocol & { mcap_usd: number };
const FOLDS = 5;
const MIN_FAMILIES = 25;

export function quantile(values: number[], fraction: number): number {
  if (!values.length) {
    throw new RangeError('quantile requires at least one value');
  }
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
    throw new RangeError(`quantile fraction must be within [0, 1], got ${fraction}`);
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * fraction;
  return sorted[Math.floor(index)]! + (index % 1) * (sorted[Math.ceil(index)]! - sorted[Math.floor(index)]!);
}

export function eligible(row: SnapshotProtocol): row is Peer {
  return Number.isFinite(row.tvl_usd) && row.tvl_usd >= 5_000_000
    && row.mcap_usd !== null && Number.isFinite(row.mcap_usd) && row.mcap_usd > 0
    && Boolean(row.gecko_id || row.symbol) && row.category !== 'CEX'
    && !/\b(wrapped|staked|restaked)\b/i.test(row.name);
}

// Group known shared token IDs and common version suffixes transitively.
export function families(rows: Peer[]): Peer[][] {
  const parents = rows.map((_, i) => i);
  function root(i: number): number {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]!]!;
      i = parents[i]!;
    }
    return i;
  }
  const seen = new Map<string, number>();
  rows.forEach((row, i) => {
    const base = row.slug.toLowerCase().replace(/-v?\d+(?:[.-]\d+)?$/, '');
    const keys = ['slug:' + base];
    if (row.gecko_id?.trim()) keys.push('token:' + row.gecko_id.trim().toLowerCase());
    for (const key of keys) {
      const previous = seen.get(key);
      if (previous !== undefined) parents[root(i)] = root(previous);
      else seen.set(key, i);
    }
  });
  const groups = new Map<number, Peer[]>();
  rows.forEach((row, i) => {
    const key = root(i);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  });
  return [...groups.values()];
}

export type RobustVariant = 'baseline' | 'leverage' | 'local-peers' | 'strong-shrink' | 'median-slope';

function robustSize(rows: Peer[], variant: RobustVariant): Predict {
  const center = quantile(rows.map(row => Math.log(row.tvl_usd)), 0.5);
  const observations = rows.map(row => ({ x: Math.log(row.tvl_usd) - center, y: Math.log(row.mcap_usd) }));
  const leverageLimit = Math.max(0.5, quantile(observations.map(point => Math.abs(point.x)), 0.9));
  let intercept = quantile(observations.map(point => point.y), 0.5);
  let slope = 0.5;
  if (variant === 'median-slope') {
    const slopes: number[] = [];
    for (const [i, a] of observations.entries()) {
      for (let j = i + 1; j < observations.length; j++) {
        const b = observations[j]!;
        const dx = b.x - a.x;
        if (Math.abs(dx) > 1e-9) slopes.push((b.y - a.y) / dx);
      }
    }
    if (slopes.length) slope = Math.max(0, Math.min(1.5, quantile(slopes, 0.5)));
    intercept = quantile(observations.map(({ x, y }) => y - slope * x), 0.5);
  }
  const iterations = variant === 'median-slope' ? 0 : 12;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const residuals = observations.map(({ x, y }) => y - intercept - slope * x);
    const median = quantile(residuals, 0.5);
    const scale = Math.max(0.1, 1.4826 * quantile(residuals.map(value => Math.abs(value - median)), 0.5));
    let total = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    observations.forEach(({ x, y }, i) => {
      const residualWeight = Math.min(1, 1.345 * scale / Math.max(1e-9, Math.abs(residuals[i]!)));
      const leverageWeight = variant === 'baseline' ? 1 : Math.min(1, leverageLimit / Math.max(1e-9, Math.abs(x))) ** 2;
      const weight = residualWeight * leverageWeight;
      total += weight;
      sx += weight * x;
      sy += weight * y;
      sxx += weight * x * x;
      sxy += weight * x * y;
    });
    const variance = sxx - sx * sx / total;
    if (variance > 1e-9) slope = Math.max(0, Math.min(1.5, (sxy - sx * sy / total) / variance));
    intercept = (sy - slope * sx) / total;
  }
  const offsets = new Map<string, { x: number; residual: number }[]>();
  rows.forEach((row, i) => {
    if (!row.category) return;
    const values = offsets.get(row.category) ?? [];
    const { x, y } = observations[i]!;
    values.push({ x, residual: y - intercept - slope * x });
    offsets.set(row.category, values);
  });
  const adjustments = new Map([...offsets].map(([category, values]) => [
    category, quantile(values.map(point => point.residual), 0.5) * values.length / (values.length + 8),
  ]));
  const offsetFor = (row: SnapshotProtocol, x: number) => {
    const category = row.category ?? '';
    const target = category === 'Lending' || category === 'Canonical Bridge';
    let offset = adjustments.get(category) ?? 0;
    if (target && variant === 'strong-shrink') {
      const n = offsets.get(category)?.length ?? 0;
      offset *= (n + 8) / (n + 16);
    }
    if (target && variant === 'local-peers') {
      const peers = (offsets.get(category) ?? []).map(point => ({
        residual: point.residual,
        weight: Math.exp(-Math.abs(point.x - x)),
      })).sort((a, b) => a.residual - b.residual);
      const total = peers.reduce((sum, point) => sum + point.weight, 0);
      let cumulative = 0;
      const median = peers.find(point => (cumulative += point.weight) >= total / 2);
      offset = median ? median.residual * total / (total + 4) : 0;
    }
    return offset;
  };
  return withExplanation(row => {
    const x = Math.log(row.tvl_usd) - center;
    return Math.exp(intercept + slope * x + offsetFor(row, x));
  }, row => {
    const x = Math.log(row.tvl_usd) - center;
    return {
      size_value: Math.exp(intercept + slope * x),
      category_multiplier: Math.exp(offsetFor(row, x)),
      momentum_multiplier: 1,
      age_multiplier: 1,
      size_exponent: slope,
    };
  });
}

export function fit(id: Candidate, rows: Peer[], asOf: string, variant: RobustVariant = 'baseline'): Predict {
  const comparables = buildComparables(rows, MODEL.base_multiple);
  if (id === 'reference') {
    const factors = (row: SnapshotProtocol) => {
      const evidence = assessEvidence(row, null, comparables(row.category));
      const result = impliedValue(row, asOf, { ...MODEL, base_multiple: evidence.multiple });
      return { result, market: comparables(null).market.median, multiple: evidence.multiple };
    };
    return withExplanation(row => factors(row).result.implied, row => {
      const { result, market, multiple } = factors(row);
      return {
        size_value: row.tvl_usd * market, category_multiplier: multiple / market,
        momentum_multiplier: result.growthMult, age_multiplier: result.maturityMult, size_exponent: 1,
      };
    });
  }
  if (id === 'global-multiple' || !rows.length) {
    const multiple = comparables(null).market.median;
    return withExplanation(row => row.tvl_usd * multiple, row => ({
      size_value: row.tvl_usd * multiple, category_multiplier: 1,
      momentum_multiplier: 1, age_multiplier: 1, size_exponent: 1,
    }));
  }
  const predict = robustSize(rows, variant);
  if (id === 'robust-size') return predict;
  const adjustments = (row: SnapshotProtocol) => {
    const momentum = 1 + Math.max(-60, Math.min(120, row.change_7d ?? 0)) * 0.002;
    const age = ageDays(asOf, row.listed_at);
    const maturity = id === 'robust-size-momentum-age' && age !== null
      ? 0.9 + 0.2 * Math.min(age, 1095) / 1095
      : 1;
    return { momentum_multiplier: momentum, age_multiplier: maturity };
  };
  return withExplanation(row => {
    const { momentum_multiplier, age_multiplier } = adjustments(row);
    return predict(row) * momentum_multiplier * age_multiplier;
  }, row => ({ ...predict.explain(row), ...adjustments(row) }));
}

function residuals(id: Candidate, groups: Peer[][], asOf: string): number[] {
  const values: number[] = [];
  for (let fold = 0; fold < FOLDS; fold++) {
    const predict = fit(id, groups.filter((_, i) => i % FOLDS !== fold).flat(), asOf);
    for (const group of groups.filter((_, i) => i % FOLDS === fold)) {
      for (const row of group) values.push(Math.log(row.mcap_usd) - Math.log(predict(row)));
    }
  }
  return values;
}

function compare(groups: Peer[][], asOf: string) {
  return candidates.map(model => {
    const errors = residuals(model, groups, asOf);
    return {
      model,
      errors,
      median_absolute_log_error: quantile(errors.map(Math.abs), 0.5),
    };
  });
}

type Evaluation = ReturnType<typeof compare>[number];

function select(scores: Evaluation[]): Evaluation {
  const reference = scores[0]!;
  const best = scores.reduce((current, next) =>
    next.median_absolute_log_error < current.median_absolute_log_error ? next : current);
  return best.median_absolute_log_error < reference.median_absolute_log_error * 0.95 ? best : reference;
}

function range(errors: number[]): [number, number] {
  return [Math.min(0, quantile(errors, 0.1)), Math.max(0, quantile(errors, 0.9))];
}

export interface HeldOutPeer {
  slug: string;
  category: string | null;
  fold: number;
  model: Candidate;
  logError: number;
  referenceLogError: number;
  covered: boolean;
}

export function validate(snapshot: Snapshot, onHeldOutPeer?: (result: HeldOutPeer) => void) {
  const ordered = snapshot.protocols.filter(eligible)
    .sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  const groups = families(ordered);
  const summary = { peer_count: ordered.length, family_count: groups.length, folds: FOLDS, minimum_families: MIN_FAMILIES };
  if (groups.length < MIN_FAMILIES) {
    return {
      predict: fit('reference', ordered, snapshot.as_of),
      interval: null,
      report: { ...summary, selected: 'reference' as Candidate, candidates: [], nested: null },
    };
  }

  const scores = compare(groups, snapshot.as_of);
  const winner = select(scores);
  const nestedErrors: number[] = [];
  const nestedReferenceErrors: number[] = [];
  let covered = 0;
  for (let fold = 0; fold < FOLDS; fold++) {
    const train = groups.filter((_, index) => index % FOLDS !== fold);
    const test = groups.filter((_, index) => index % FOLDS === fold).flat();
    const chosen = select(compare(train, snapshot.as_of));
    const predict = fit(chosen.model, train.flat(), snapshot.as_of);
    const reference = fit('reference', train.flat(), snapshot.as_of);
    const [low, high] = range(chosen.errors);
    for (const row of test) {
      const error = Math.log(row.mcap_usd) - Math.log(predict(row));
      nestedErrors.push(Math.abs(error));
      const referenceError = Math.log(row.mcap_usd) - Math.log(reference(row));
      nestedReferenceErrors.push(Math.abs(referenceError));
      const inRange = error >= low && error <= high;
      if (inRange) covered++;
      onHeldOutPeer?.({
        slug: row.slug, category: row.category, fold, model: chosen.model,
        logError: error, referenceLogError: referenceError, covered: inRange,
      });
    }
  }
  return {
    predict: fit(winner.model, ordered, snapshot.as_of),
    interval: range(winner.errors),
    report: {
      ...summary,
      selected: winner.model,
      candidates: scores.map(({ model, median_absolute_log_error }) => ({ model, median_absolute_log_error })),
      nested: {
        median_absolute_log_error: quantile(nestedErrors, 0.5),
        reference_median_absolute_log_error: quantile(nestedReferenceErrors, 0.5),
        peer_interval_coverage: covered / nestedErrors.length,
      },
    },
  };
}

export interface ValidationDiagnosticSummary {
  selected: Candidate;
  peer_count: number;
  family_count: number;
  used_nested_cv: boolean;
  selected_error_factor: number | null;
  reference_error_factor: number | null;
  relative_error_reduction_percent: number | null;
  peer_interval_coverage_percent: number | null;
}

/**
 * Summarize a validation report into human-readable error factors and relative reduction metrics.
 */
export function summarizeValidationReport(
  report: ReturnType<typeof validate>['report'],
): ValidationDiagnosticSummary {
  const nested = report.nested;
  if (!nested) {
    return {
      selected: report.selected,
      peer_count: report.peer_count,
      family_count: report.family_count,
      used_nested_cv: false,
      selected_error_factor: null,
      reference_error_factor: null,
      relative_error_reduction_percent: null,
      peer_interval_coverage_percent: null,
    };
  }
  const refErr = nested.reference_median_absolute_log_error;
  const selErr = nested.median_absolute_log_error;
  const reduction = refErr > 0 ? ((refErr - selErr) / refErr) * 100 : 0;
  return {
    selected: report.selected,
    peer_count: report.peer_count,
    family_count: report.family_count,
    used_nested_cv: true,
    selected_error_factor: Math.exp(selErr),
    reference_error_factor: Math.exp(refErr),
    relative_error_reduction_percent: reduction,
    peer_interval_coverage_percent: nested.peer_interval_coverage * 100,
  };
}
