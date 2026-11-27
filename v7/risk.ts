import type { BoardRow } from '../anchored/lib/model.ts';

export const reviewThresholds = {
  elevatedRisk: 40,
  minimumCategoryPeers: 3,
};

export function reviewSignals(row: BoardRow, lower: number, upper: number) {
  const downsidePercent = 100 * (1 - lower / row.implied_value_usd);
  const upsideMultiple = upper / row.implied_value_usd;
  const observedFields = [row.change_7d !== null, row.age_days !== null, row.chains.some(chain => chain.trim())];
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
