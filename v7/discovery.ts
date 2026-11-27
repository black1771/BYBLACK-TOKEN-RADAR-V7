import { isPreToken, isRankable, type BoardRow, type Snapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';

function tokenRecord(protocol: SnapshotProtocol) {
  const fields = [
    protocol.mcap_usd !== null && 'market cap',
    protocol.gecko_id !== null && 'CoinGecko ID',
    protocol.symbol !== null && 'symbol',
  ].filter(Boolean);
  return fields.length ? 'Recorded fields: ' + fields.join(', ') + '.' : 'No token fields recorded in the snapshot.';
}

function exclusion(protocol: SnapshotProtocol): string {
  if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(protocol.name)) return 'Version suffix indicates a possible child product.';
  if (['CEX', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge'].includes(protocol.category ?? '')) {
    return 'Category excluded by the V7 candidate policy: ' + protocol.category + '.';
  }
  if (/\b(wrapped|staked|restaked)\b/i.test(protocol.name)) return 'Name indicates a possible wrapped or staking product.';
  return 'Matches a linked-product exclusion in the V7 candidate policy.';
}

function reviewReason(protocol: SnapshotProtocol): string {
  const category = protocol.category ?? '';
  if (/staking|restaked|wrapper/i.test(category)) return 'Product category suggests a receipt, wrapper or underlying token relationship.';
  if (/exchange/i.test(protocol.name) || /marketplace/i.test(category)) return 'Confirm whether this is the protocol itself, an exchange or a venue product.';
  if (/[-\s](?:lending|perps|spot|curator|strategies|prime|layer|core)$/i.test(protocol.slug)) {
    return 'Product-style name. Confirm whether it has an independent token or belongs to a parent.';
  }
  return 'Parent relationship and independent token status are unavailable in this snapshot.';
}

export function discoveryLedger(snapshot: Snapshot, board: BoardRow[]) {
  const ranks = new Map(board.map(row => [row.slug, row.rank]));
  const watchlist = new Set(snapshot.watchlist);
  return snapshot.protocols.map(protocol => {
    const rank = ranks.get(protocol.slug) ?? null;
    const entry = {
      slug: protocol.slug, name: protocol.name, category: protocol.category, tvl_usd: protocol.tvl_usd,
      chains: protocol.chains, rank, token_record: tokenRecord(protocol),
      launch_probability: null,
    };
    if (watchlist.has(entry.slug)) {
      return { ...entry, status: 'watchlist', reason: 'Included by the official watchlist.', review: null };
    }
    if (rank !== null) {
      return { ...entry, status: 'ranked', reason: 'Passed the V7 eligibility filter and early TVL selection.', review: null };
    }
    if (!isPreToken(protocol)) {
      const priced = protocol.mcap_usd !== null && protocol.mcap_usd > 0;
      return {
        ...entry, status: priced ? 'live' : 'token-recorded',
        reason: priced ? 'Snapshot contains a positive market cap. Excluded from conditional valuation.'
          : 'Token information was recorded without a positive market cap.',
        review: null,
      };
    }
    if (!isRankable(protocol)) return { ...entry, status: 'excluded', reason: exclusion(protocol), review: null };
    if (protocol.tvl_usd >= snapshot.floor_usd) {
      return {
        ...entry, status: 'threshold-review',
        reason: 'Meets the local eligibility filter but is outside the official watchlist and at or above the early inclusion threshold.',
        review: reviewReason(protocol),
      };
    }
    return { ...entry, status: 'excluded', reason: 'Passed eligibility but fell outside the early TVL selection limit.', review: null };
  });
}
