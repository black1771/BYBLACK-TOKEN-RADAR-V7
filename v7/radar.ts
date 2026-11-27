import { buildRadar, radarRow, type Snapshot } from '../anchored/lib/model.ts';
import { quantile, validate, type HeldOutPeer } from './validation.ts';
import { reviewSignals, reviewThresholds } from './risk.ts';

const MAX_VALUE = 100_000_000_000_000;
const dollars = (value: number) => Math.min(MAX_VALUE, Math.max(1, Math.round(value)));

export function buildV7(snapshot: Snapshot) {
  const reference = buildRadar(snapshot);
  const categoryHeldOut = new Map<string, HeldOutPeer[]>();
  const { predict, interval, report } = validate(snapshot, peer => {
    if (peer.category === null) return;
    const observed = categoryHeldOut.get(peer.category) ?? [];
    observed.push(peer);
    categoryHeldOut.set(peer.category, observed);
  });
  const categoryValidation = [...categoryHeldOut.entries()].map(([category, observed]) => ({
    category,
    count: observed.length,
    median_absolute_log_error: quantile(observed.map(peer => Math.abs(peer.logError)), 0.5),
    range_coverage: observed.filter(peer => peer.covered).length / observed.length,
  }));
  const board = reference.board.map(row => {
    const value = report.selected === 'reference' ? row.implied_value_usd : dollars(predict(row));
    const legacy = radarRow(row);
    const lower = interval ? dollars(value * Math.exp(interval[0])) : dollars(legacy.bear_value_usd);
    const upper = interval ? dollars(value * Math.exp(interval[1])) : dollars(legacy.bull_value_usd);
    const valuationLower = Math.min(lower, value);
    const valuationUpper = Math.max(upper, value);
    const riskIndicators = [
      { label: 'Protocol capital (TVL)', value: row.tvl_usd, unit: 'usd' },
      { label: 'Seven-day TVL momentum', value: row.change_7d, unit: 'percent' },
      { label: 'Recorded deployment chains', value: new Set(row.chains.map(chain => chain.trim().toLowerCase()).filter(Boolean)).size || null, unit: 'count' },
      { label: 'Trading depth', value: null, unit: 'usd' },
      { label: 'Trading volume', value: null, unit: 'usd' },
      { label: 'Realized volatility', value: null, unit: 'percent' },
    ];
    return {
      ...row,
      evidence: {
        ...row.evidence,
        risk_factors: row.evidence.risk_factors.map(factor =>
          factor.label === 'Smaller recorded liquidity base'
            ? { ...factor, label: 'Lower recorded protocol TVL' }
            : factor),
      },
      risk_indicators: riskIndicators,
      review: reviewSignals({ ...row, implied_value_usd: value }, valuationLower, valuationUpper),
      implied_value_usd: value,
      valuation: {
        method: report.selected,
        interval_method: interval ? 'held-out peer residuals' : 'peer quartile scenarios',
        lower_usd: valuationLower,
        upper_usd: valuationUpper,
      },
    };
  }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.rank - b.rank)
    .map((row, index) => ({ ...row, rank: index + 1 }));

  const radar = {
    ...reference.radar,
    model_version: 'byblack-v7',
    validation: report,
    category_validation: categoryValidation,
    review_thresholds: reviewThresholds,
    rows: board.map(row => ({
      ...radarRow(row),
      bear_value_usd: row.valuation.lower_usd,
      bull_value_usd: row.valuation.upper_usd,
      valuation: row.valuation,
      risk_indicators: row.risk_indicators,
      review: row.review,
    })),
  };
  return { board, radar };
}
