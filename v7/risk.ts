import type { BoardRow } from '../anchored/lib/model.ts';

export const reviewThresholds = {
  elevatedRisk: 40,
  minimumCategoryPeers: 3,
};

export interface ReviewSignals {
  downside_percent: number;
  upside_multiple: number;
  observed_field_count: number;
  observed_field_total: number;
  elevated_risk: boolean;
  limited_category_peers: boolean;
  incomplete_snapshot: boolean;
}

export interface ReviewSummary {
  total_rows: number;
  elevated_risk_count: number;
  limited_category_peers_count: number;
  incomplete_snapshot_count: number;
  max_downside_percent: number;
  max_upside_multiple: number;
}

/**
 * Compute risk and evidence review flags for a ranked board row within its valuation bounds.
 */
export function reviewSignals(row: BoardRow, lower: number, upper: number): ReviewSignals {
  if (!Number.isFinite(row.implied_value_usd) || row.implied_value_usd <= 0) {
    throw new RangeError(`implied_value_usd must be a positive finite number, got ${row.implied_value_usd}`);
  }
  if (!Number.isFinite(lower) || lower <= 0 || !Number.isFinite(upper) || upper <= 0) {
    throw new RangeError('valuation bounds lower and upper must be positive finite numbers');
  }
  if (lower > row.implied_value_usd || upper < row.implied_value_usd) {
    throw new RangeError('valuation bounds must bracket implied_value_usd');
  }
  const downsidePercent = 100 * (1 - lower / row.implied_value_usd);
  const upsideMultiple = upper / row.implied_value_usd;
  const hasGrowth = row.change_7d !== null && Number.isFinite(row.change_7d);
  const hasAge = row.age_days !== null && Number.isFinite(row.age_days) && row.age_days >= 0;
  const hasChain = Array.isArray(row.chains) && row.chains.some(chain => typeof chain === 'string' && chain.trim().length > 0);
  const observedFields = [hasGrowth, hasAge, hasChain];
  const observedFieldCount = observedFields.filter(Boolean).length;
  return {
    downside_percent: downsidePercent,
    upside_multiple: upsideMultiple,
    observed_field_count: observedFieldCount,
    observed_field_total: observedFields.length,
    elevated_risk: row.evidence.risk_score >= reviewThresholds.elevatedRisk,
    limited_category_peers: row.evidence.peer_count < reviewThresholds.minimumCategoryPeers,
    incomplete_snapshot: observedFieldCount < observedFields.length,
  };
}

/**
 * Aggregate review signal counts and extreme scenario bounds across a list of signal entries.
 */
export function summarizeReviewSignals(signals: readonly ReviewSignals[]): ReviewSummary {
  let elevatedRiskCount = 0;
  let limitedCategoryPeersCount = 0;
  let incompleteSnapshotCount = 0;
  let maxDownsidePercent = 0;
  let maxUpsideMultiple = 0;

  for (const entry of signals) {
    if (entry.elevated_risk) elevatedRiskCount++;
    if (entry.limited_category_peers) limitedCategoryPeersCount++;
    if (entry.incomplete_snapshot) incompleteSnapshotCount++;
    if (entry.downside_percent > maxDownsidePercent) maxDownsidePercent = entry.downside_percent;
    if (entry.upside_multiple > maxUpsideMultiple) maxUpsideMultiple = entry.upside_multiple;
  }

  return {
    total_rows: signals.length,
    elevated_risk_count: elevatedRiskCount,
    limited_category_peers_count: limitedCategoryPeersCount,
    incomplete_snapshot_count: incompleteSnapshotCount,
    max_downside_percent: maxDownsidePercent,
    max_upside_multiple: maxUpsideMultiple,
  };
}
