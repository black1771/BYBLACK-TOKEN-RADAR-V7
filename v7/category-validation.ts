import type { Snapshot, SnapshotProtocol } from '../anchored/lib/model.ts';
import { eligible, families, fit, quantile, type Peer } from './validation.ts';

const targets = ['Lending', 'Canonical Bridge'] as const;
const methods = ['baseline', 'bias', 'size', 'chain'] as const;
type Method = typeof methods[number];
type Predict = (row: SnapshotProtocol) => number;
type Target = typeof targets[number];
const folds = 5;

function groupedFold(groups: Peer[][], fold: number) {
  return {
    train: groups.filter((_, i) => i % folds !== fold),
    test: groups.filter((_, i) => i % folds === fold).flat(),
  };
}

function key(row: SnapshotProtocol): string[] {
  return [...new Set(row.chains.map(chain => chain.trim().toLowerCase()).filter(Boolean))];
}

function medianError(errors: number[]): number | null {
  return errors.length ? quantile(errors.map(Math.abs), 0.5) : null;
}

function bounded(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value));
}

export function fitCategoryModels(groups: Peer[][], asOf: string) {
  const base = (rows: Peer[]) => fit('robust-size-momentum-age', rows, asOf);
  const production = base(groups.flat());
  const residuals: Array<{ row: Peer; error: number }> = [];
  for (let fold = 0; fold < folds; fold++) {
    const { train, test } = groupedFold(groups, fold);
    const predict = base(train.flat());
    for (const row of test) {
      if (targets.some(category => category === row.category)) {
        residuals.push({ row, error: Math.log(row.mcap_usd) - Math.log(predict(row)) });
      }
    }
  }
  const effects = new Map(targets.flatMap(category => {
    const peers = residuals.filter(point => point.row.category === category);
    if (peers.length < 5) return [];
    const center = quantile(peers.map(point => Math.log(point.row.tvl_usd)), 0.5);
    const weight = peers.length / (peers.length + 8);
    const bias = weight * bounded(quantile(peers.map(point => point.error), 0.5), Math.log(2));
    const slopes: number[] = [];
    for (const [i, point] of peers.entries()) {
      for (const other of peers.slice(i + 1)) {
        const dx = Math.log(other.row.tvl_usd / point.row.tvl_usd);
        if (Math.abs(dx) >= Math.log(1.5)) slopes.push((other.error - point.error) / dx);
      }
    }
    const slope = slopes.length ? weight * bounded(quantile(slopes, 0.5), 0.5) : 0;
    const chainPeers = peers.map(point => ({ chains: key(point.row), error: point.error }));
    return [[category, { bias, slope, center, chainPeers }] as const];
  }));
  return {
    predict(method: Method, row: SnapshotProtocol): number {
      const value = production(row);
      const spec = effects.get(row.category as Target);
      if (!spec || method === 'baseline') return value;
      let correction = spec.bias;
      if (method === 'size') {
        correction += spec.slope * bounded(Math.log(row.tvl_usd) - spec.center, Math.log(4));
      }
      if (method === 'chain') {
        const chains = new Set(key(row));
        const neighbors = spec.chainPeers.filter(point => point.chains.some(chain => chains.has(chain)));
        if (neighbors.length >= 3) {
          correction += neighbors.length / (neighbors.length + 10)
            * bounded(quantile(neighbors.map(point => point.error), 0.5) - spec.bias, Math.log(2));
        }
      }
      return value * Math.exp(bounded(correction, Math.log(2)));
    },
  };
}

function groupPeers(snapshot: Snapshot): Peer[][] {
  return families(snapshot.protocols.filter(eligible).sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

function residual(row: Peer, predict: Predict): number {
  return Math.log(row.mcap_usd) - Math.log(predict(row));
}

type CandidateErrors = Record<Method, number[]>;

function blankErrors(): CandidateErrors {
  return { baseline: [], bias: [], size: [], chain: [] };
}

function evaluate(groups: Peer[][], asOf: string) {
  const result = new Map(targets.map(category => [category, blankErrors()]));
  for (let fold = 0; fold < folds; fold++) {
    const { train, test } = groupedFold(groups, fold);
    const model = fitCategoryModels(train, asOf);
    for (const row of test) {
      const errors = result.get(row.category as Target);
      if (!errors) continue;
      for (const method of methods) errors[method].push(residual(row, item => model.predict(method, item)));
    }
  }
  return result;
}

function choose(errors: CandidateErrors): Method {
  const baseline = medianError(errors.baseline);
  if (baseline === null || errors.baseline.length < 8) return 'baseline';
  let method: Method = 'baseline';
  let cutoff = baseline * 0.95;
  for (const candidate of methods.slice(1)) {
    const score = medianError(errors[candidate]);
    if (score !== null && score < cutoff) {
      cutoff = score;
      method = candidate;
    }
  }
  return method;
}

export function evaluateCategoryModels(snapshot: Snapshot) {
  const groups = groupPeers(snapshot);
  const fixed = evaluate(groups, snapshot.as_of);
  const nested = new Map(targets.map(category => [category, { errors: [] as number[], selections: [] as Method[] }]));
  for (let fold = 0; fold < folds; fold++) {
    const { train, test } = groupedFold(groups, fold);
    const inner = evaluate(train, snapshot.as_of);
    const model = fitCategoryModels(train, snapshot.as_of);
    for (const category of targets) {
      const chosen = choose(inner.get(category)!);
      const summary = nested.get(category)!;
      summary.selections.push(chosen);
      for (const row of test.filter(item => item.category === category)) {
        summary.errors.push(residual(row, item => model.predict(chosen, item)));
      }
    }
  }
  return Object.fromEntries(targets.map(category => {
    const candidates = fixed.get(category)!;
    const result = nested.get(category)!;
    return [category, {
      n: candidates.baseline.length,
      fixed: Object.fromEntries(methods.map(method => [method, medianError(candidates[method])])),
      nested: medianError(result.errors),
      outer_fold_selections: result.selections,
    }];
  }));
}
