import { isPreToken, type Snapshot } from '../anchored/lib/model.ts';

export interface SnapshotAuditStats {
  total_protocols: number;
  watchlist_count: number;
  pre_token_count: number;
  live_priced_count: number;
  missing_category_count: number;
  missing_chain_count: number;
  missing_age_count: number;
  missing_growth_count: number;
}

export interface SnapshotAuditReport {
  ok: boolean;
  issues: string[];
  stats: SnapshotAuditStats;
}

function isValidIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

/**
 * Audit a parsed competition snapshot for structural integrity, watchlist consistency, and field completeness.
 */
export function auditSnapshotConsistency(snapshot: Snapshot): SnapshotAuditReport {
  const issues: string[] = [];

  if (!isValidIsoDay(snapshot.as_of)) {
    issues.push(`invalid snapshot as_of date: ${snapshot.as_of}`);
  }
  if (!Number.isFinite(snapshot.floor_usd) || snapshot.floor_usd <= 0) {
    issues.push(`invalid floor_usd: ${snapshot.floor_usd}`);
  }

  const bySlug = new Map<string, Snapshot['protocols'][number]>();
  let preTokenCount = 0;
  let livePricedCount = 0;
  let missingCategoryCount = 0;
  let missingChainCount = 0;
  let missingAgeCount = 0;
  let missingGrowthCount = 0;

  for (const protocol of snapshot.protocols) {
    if (bySlug.has(protocol.slug)) {
      issues.push(`duplicate protocol slug: ${protocol.slug}`);
    } else {
      bySlug.set(protocol.slug, protocol);
    }

    if (!Number.isFinite(protocol.tvl_usd) || protocol.tvl_usd < 0) {
      issues.push(`invalid tvl_usd for ${protocol.slug}: ${protocol.tvl_usd}`);
    }
    if (protocol.mcap_usd !== null && (!Number.isFinite(protocol.mcap_usd) || protocol.mcap_usd <= 0)) {
      issues.push(`invalid mcap_usd for ${protocol.slug}: ${protocol.mcap_usd}`);
    }
    if (protocol.change_7d !== null && !Number.isFinite(protocol.change_7d)) {
      issues.push(`non-finite change_7d for ${protocol.slug}`);
    }
    if (protocol.listed_at !== null && !isValidIsoDay(protocol.listed_at)) {
      issues.push(`invalid listed_at date for ${protocol.slug}: ${protocol.listed_at}`);
    }

    if (isPreToken(protocol)) preTokenCount++;
    if (protocol.mcap_usd !== null && protocol.mcap_usd > 0) livePricedCount++;
    if (!protocol.category || !protocol.category.trim()) missingCategoryCount++;
    if (!protocol.chains.some(chain => chain.trim().length > 0)) missingChainCount++;
    if (protocol.listed_at === null) missingAgeCount++;
    if (protocol.change_7d === null) missingGrowthCount++;
  }

  const seenWatchlist = new Set<string>();
  for (const slug of snapshot.watchlist) {
    if (seenWatchlist.has(slug)) {
      issues.push(`duplicate watchlist slug: ${slug}`);
      continue;
    }
    seenWatchlist.add(slug);
    const protocol = bySlug.get(slug);
    if (!protocol) {
      issues.push(`watchlist names unknown protocol: ${slug}`);
      continue;
    }
    if (protocol.tvl_usd < snapshot.floor_usd) {
      issues.push(`watchlist protocol ${slug} is below floor_usd (${protocol.tvl_usd} < ${snapshot.floor_usd})`);
    }
    if (!isPreToken(protocol)) {
      issues.push(`watchlist protocol ${slug} has recorded token fields`);
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    stats: {
      total_protocols: snapshot.protocols.length,
      watchlist_count: snapshot.watchlist.length,
      pre_token_count: preTokenCount,
      live_priced_count: livePricedCount,
      missing_category_count: missingCategoryCount,
      missing_chain_count: missingChainCount,
      missing_age_count: missingAgeCount,
      missing_growth_count: missingGrowthCount,
    },
  };
}
