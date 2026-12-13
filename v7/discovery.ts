import { EARLY_ROWS, earlyCandidatePool, isPreToken, isRankable, type BoardRow, type EarlySelection, type Snapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';
import { farmResearch } from './farm-research.ts';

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

function candidateReview(protocol: SnapshotProtocol): string | null {
  if (/staking|restaked|wrapper/i.test(protocol.category ?? '')) {
    return 'Review whether this staking or wrapper product has an independent token or belongs to a parent protocol.';
  }
  if (/\bstaking\b/i.test(protocol.name)) {
    return 'Name suggests a staking product; verify its parent and token relationship before treating it as an independent launch candidate.';
  }
  if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)(?:\b|[-\s])/i.test(protocol.name)) {
    return 'Exchange-branded name; verify whether this is a standalone protocol or an exchange-linked product.';
  }
  return null;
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
  const protocols = new Map<string, SnapshotProtocol>();
  for (const protocol of snapshot.protocols) {
    if (protocols.has(protocol.slug)) throw new Error(`discovery snapshot repeats protocol ${protocol.slug}`);
    protocols.set(protocol.slug, protocol);
  }

  const watchlist = new Set(snapshot.watchlist);
  if (watchlist.size !== snapshot.watchlist.length) throw new Error('discovery snapshot repeats a watchlist slug');
  for (const slug of watchlist) {
    if (!protocols.has(slug)) throw new Error(`discovery watchlist names unknown protocol ${slug}`);
  }

  const earlyPool = earlyCandidatePool(snapshot);
  const earlyPositions = new Map(earlyPool.map((protocol, index) => [protocol.slug, index + 1]));
  const selected = new Set(earlyPool.slice(0, EARLY_ROWS).map(protocol => protocol.slug));
  const expectedBoard = new Set([...watchlist, ...selected]);
  const ranks = new Map<string, number>();
  const seenRanks = new Set<number>();
  for (const row of board) {
    if (!protocols.has(row.slug)) throw new Error(`discovery board names unknown protocol ${row.slug}`);
    if (ranks.has(row.slug)) throw new Error(`discovery board repeats protocol ${row.slug}`);
    if (!Number.isSafeInteger(row.rank) || row.rank < 1 || row.rank > board.length) {
      throw new Error(`discovery board has invalid rank ${row.rank} for ${row.slug}`);
    }
    if (seenRanks.has(row.rank)) throw new Error(`discovery board repeats rank ${row.rank}`);
    if (!expectedBoard.has(row.slug)) throw new Error(`discovery board ranks unselected protocol ${row.slug}`);
    ranks.set(row.slug, row.rank);
    seenRanks.add(row.rank);
  }
  if (board.length !== expectedBoard.size) {
    const missing = [...expectedBoard].filter(slug => !ranks.has(slug));
    throw new Error(`discovery board has ${board.length} rows; expected ${expectedBoard.size}${missing.length ? ` (missing ${missing.slice(0, 5).join(', ')})` : ''}`);
  }
  for (let rank = 1; rank <= board.length; rank++) {
    if (!seenRanks.has(rank)) throw new Error(`discovery board is missing rank ${rank}`);
  }

  const cutoffTvl = earlyPool[Math.min(EARLY_ROWS, earlyPool.length) - 1]?.tvl_usd ?? null;
  return snapshot.protocols.map(protocol => {
    const rank = ranks.get(protocol.slug) ?? null;
    const poolPosition = earlyPositions.get(protocol.slug);
    const earlySelection: EarlySelection | null = poolPosition === undefined ? null : {
      pool_position: poolPosition,
      pool_size: earlyPool.length,
      limit: EARLY_ROWS,
      cutoff_tvl_usd: cutoffTvl,
      selected: poolPosition <= EARLY_ROWS,
    };
    const research = farmResearch(protocol);
    const entry = {
      slug: protocol.slug, name: protocol.name, category: protocol.category, tvl_usd: protocol.tvl_usd,
      chains: protocol.chains, rank, token_record: tokenRecord(protocol),
      early_selection: earlySelection,
      candidate_review: candidateReview(protocol),
      token_evidence_review: research ? {
        checked_on: research.checked_on,
        status: research.status,
        note: research.note,
        sources: research.sources,
      } : null,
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
    return {
      ...entry, status: 'excluded',
      reason: `Eligible early pool position ${poolPosition} is outside the top ${EARLY_ROWS} by TVL (slug breaks ties).`,
      review: null,
    };
  });
}

export type DiscoveryStatus = 'watchlist' | 'ranked' | 'live' | 'token-recorded' | 'threshold-review' | 'excluded';

export interface DiscoverySummary {
  total: number;
  by_status: Record<DiscoveryStatus, number>;
  candidate_review_count: number;
  token_evidence_review_count: number;
}

/**
 * Summarize candidate accounting statuses and review annotations across a discovery ledger.
 */
export function summarizeDiscovery(entries: ReturnType<typeof discoveryLedger>): DiscoverySummary {
  const byStatus: Record<DiscoveryStatus, number> = {
    watchlist: 0,
    ranked: 0,
    live: 0,
    'token-recorded': 0,
    'threshold-review': 0,
    excluded: 0,
  };
  let candidateReviewCount = 0;
  let tokenEvidenceReviewCount = 0;

  for (const entry of entries) {
    byStatus[entry.status as DiscoveryStatus]++;
    if (entry.candidate_review !== null) candidateReviewCount++;
    if (entry.token_evidence_review !== null) tokenEvidenceReviewCount++;
  }

  return {
    total: entries.length,
    by_status: byStatus,
    candidate_review_count: candidateReviewCount,
    token_evidence_review_count: tokenEvidenceReviewCount,
  };
}
