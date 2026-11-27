import type { SnapshotProtocol } from './model.ts';

const MIN_PEER_TVL = 5_000_000;
const MIN_MULTIPLE = 0.02;
const MAX_MULTIPLE = 5;
const PRIOR_SIZE = 8;

export interface PeerBand {
  count: number;
  low: number;
  median: number;
  high: number;
}

export interface ComparableSet {
  category: PeerBand;
  market: PeerBand;
}

export interface Evidence {
  peer_count: number;
  market_peer_count: number;
  multiple: number;
  lower_multiple: number;
  upper_multiple: number;
  risk_score: number;
  risk_factors: { label: string; points: number }[];
  confidence_score: number;
  confidence_gaps: { label: string; points: number }[];
}

function quantile(sorted: number[], fraction: number): number {
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower]! + (position - lower) * (sorted[upper]! - sorted[lower]!);
}

function band(values: number[], fallback: number): PeerBand {
  const sorted = values.slice().sort((a, b) => a - b);
  if (sorted.length === 0) {
    return { count: 0, low: fallback / 2, median: fallback, high: fallback * 2 };
  }
  return {
    count: sorted.length,
    low: quantile(sorted, 0.25),
    median: quantile(sorted, 0.5),
    high: quantile(sorted, 0.75),
  };
}

function peerMultiple(protocol: SnapshotProtocol): number | null {
  const hasTokenIdentifier = Boolean(protocol.gecko_id || protocol.symbol);
  const marketCap = protocol.mcap_usd;
  if (!hasTokenIdentifier || marketCap === null || marketCap <= 0 || protocol.tvl_usd < MIN_PEER_TVL) {
    return null;
  }
  if (protocol.category === 'CEX' || /\b(wrapped|staked|restaked)\b/i.test(protocol.name)) {
    return null;
  }
  // Bound outliers before taking quantiles. The denominator is snapshot TVL.
  return Math.max(MIN_MULTIPLE, Math.min(MAX_MULTIPLE, marketCap / protocol.tvl_usd));
}

export function buildComparables(protocols: SnapshotProtocol[], fallback: number) {
  const groups = new Map<string, number[]>();
  const all: number[] = [];
  for (const protocol of protocols) {
    const ratio = peerMultiple(protocol);
    if (ratio === null) continue;
    all.push(ratio);
    if (!protocol.category) continue;
    const group = groups.get(protocol.category) ?? [];
    group.push(ratio);
    groups.set(protocol.category, group);
  }

  const market = band(all, fallback);
  const categories = new Map(Array.from(groups, ([category, values]) => [category, band(values, fallback)]));
  const noCategory = band([], fallback);
  return (category: string | null): ComparableSet => ({
    category: category ? categories.get(category) ?? noCategory : noCategory,
    market,
  });
}

export function assessEvidence(protocol: SnapshotProtocol, age: number | null, peers: ComparableSet): Evidence {
  const { category, market } = peers;
  const weight = category.count / (category.count + PRIOR_SIZE);
  const blend = (key: 'low' | 'median' | 'high') => category[key] * weight + market[key] * (1 - weight);
  const multiple = blend('median');
  const lower = blend('low');
  const upper = blend('high');

  const risk_factors: Evidence['risk_factors'] = [];
  const confidence_gaps: Evidence['confidence_gaps'] = [];
  if (protocol.change_7d === null) {
    confidence_gaps.push({ label: 'Seven-day TVL change unavailable', points: 18 });
  } else if (protocol.change_7d < 0) {
    const points = Math.min(35, Math.round(-protocol.change_7d * 0.9));
    if (points > 0) risk_factors.push({ label: 'Seven-day TVL contraction', points });
  }
  if (age === null) {
    confidence_gaps.push({ label: 'Tracking history unavailable', points: 18 });
  } else if (age < 365) {
    const points = Math.round(25 * (1 - age / 365));
    if (points > 0) risk_factors.push({ label: 'Short tracking history', points });
  }
  const knownChains = new Set(protocol.chains.map((chain) => chain.trim().toLowerCase()).filter(Boolean));
  if (knownChains.size === 0) {
    confidence_gaps.push({ label: 'Deployment chain unavailable', points: 12 });
  } else if (knownChains.size === 1) {
    risk_factors.push({ label: 'One recorded deployment chain', points: 15 });
  }
  if (protocol.tvl_usd < 100_000_000) {
    const points = Math.round(25 * (1 - protocol.tvl_usd / 100_000_000));
    if (points > 0) risk_factors.push({ label: 'Smaller recorded liquidity base', points });
  }
  const peerGap = Math.round(30 * (1 - weight));
  if (peerGap > 0) confidence_gaps.push({ label: 'Limited category comparables', points: peerGap });
  if (market.count < PRIOR_SIZE) confidence_gaps.push({ label: 'Limited market comparables', points: 20 });
  const total = (factors: Evidence['risk_factors']) => factors.reduce((sum, factor) => sum + factor.points, 0);
  const uncertainty = Math.min(0.5, total(confidence_gaps) / 200);
  return {
    peer_count: category.count,
    market_peer_count: market.count,
    multiple,
    lower_multiple: lower * (1 - uncertainty),
    upper_multiple: upper * (1 + uncertainty),
    risk_score: Math.min(100, total(risk_factors)),
    risk_factors,
    confidence_score: Math.max(0, 100 - total(confidence_gaps)),
    confidence_gaps,
  };
}
