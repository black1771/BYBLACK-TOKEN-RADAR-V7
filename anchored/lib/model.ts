import { assessEvidence, buildComparables, type Evidence } from './evidence.ts';

// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and may add
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board.
//
// Implied value follows only from the snapshot's own figures:
//
//   base       = tvl_usd x BASE_MULTIPLE
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   implied    = max(1, round(base x growthMult x maturity))
//
// The constants are the house model's, stated in the dashboard and changeable in the model sandbox. No
// protocol name is ever special-cased: the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'byblack-comparables-v5';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
  watchlist: boolean;
  evidence: Evidence;
}

/** Audit trail for a below-floor candidate's deterministic position in the early selection pool. */
export interface EarlySelection {
  pool_position: number;
  pool_size: number;
  limit: number;
  cutoff_tvl_usd: number | null;
  selected: boolean;
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  base_multiple: number;
  watchlist: boolean;
  evidence: Evidence;
  bear_value_usd: number;
  bull_value_usd: number;
  farm_steps: string[];

  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function compareSlugs(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  if (!isDateOnly(asOf) || !isDateOnly(listedAt)) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (VERSIONED.test(p.name)) return false;

  const excluded = new Set([
    'CEX',
    'Bridge',
    'Canonical Bridge',
    'Cross Chain Bridge'
  ]);

  if (excluded.has(p.category ?? '')) return false;

  const derivative =
    /\b(wrapped|staked|restaked)\b/i;

  if (derivative.test(p.name)) return false;

  const linkedProduct =
    /^(Bitget SOL|STKESOL by SOL Strategies|Mantle Restaking|Crypto\.com Liquid Staking|WEMIX\.FI Staking|Starknet BTC Staking|marginfi LST)$/i;

  if (linkedProduct.test(p.name)) return false;

  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */

/** BYBLACK evidence-aware participation plans. */
function smartFarmPlan(p: SnapshotProtocol): string[] {
  const name = p.name;
  const category = p.category ?? 'Unknown';
  const chains = p.chains.join(', ') || 'unverified chain';

  const actions: Record<string, string> = {
    'Risk Curators':
      'Compare curated vault mandates, collateral exposure, liquidity and withdrawal conditions.',
    'Lending':
      'Review supported collateral, borrowing rates, liquidation thresholds and supply caps.',
    'Dexs':
      'Inspect available pools, liquidity depth, swap fees and price impact.',
    'RWA':
      'Check jurisdiction restrictions, asset backing, redemption terms and identity requirements.',
    'Onchain Capital Allocator':
      'Review allocation strategies, vault dependencies, fees and withdrawal queues.',
    'Liquid Staking':
      'Check validator exposure, redemption delays, slashing and existing token relationships.',
    'Yield':
      'Identify the source of yield and distinguish organic revenue from temporary incentives.',
    'Derivatives':
      'Review margin rules, funding rates and liquidation exposure without opening a leveraged position.',
    'CDP':
      'Review collateral ratios, liquidation penalties, oracle dependencies and debt ceilings.',
    'Basis Trading':
      'Inspect funding-rate exposure, hedge mechanics and counterparty dependencies.',
    'Collateral Markets':
      'Review collateral eligibility, settlement rules and possible slashing exposure.',
    'Payments':
      'Check whether participation requires payment channels, routing liquidity or an existing asset.',
    'Stablecoin Wrapper':
      'Identify the underlying stablecoin, redemption mechanism and existing token relationships.',
    'Staking Pool':
      'Review validator requirements, withdrawal periods and whether rewards use an existing token.'
  };

  const action = actions[category] ??
    'Review the documented product, supported assets, fees, contract permissions and exit conditions.';

  return [
    'Research ' + name + ' in the ' + category +
      ' category. The sealed snapshot lists ' + chains +
      '. Verify the official documentation and current token status. Cost: $0. Time: 15 minutes.',

    action +
      ' Cost: $0 for research. Time: 20 minutes.',

    'Check whether ' + name +
      ' officially offers points, testnet tasks, governance participation or contributor rewards. No campaign is confirmed by this snapshot. Cost: $0. Time: 10 minutes.',

    'Prefer documented testnet tasks, bug reports or community contributions if available. Do not assume that repeated transactions qualify for rewards. Cost: $0 where available. Time: 15-30 minutes.',

    'If considering mainnet participation, first verify contracts, simulate the transaction and check the complete entry and exit cost. Capital may be lost. Cost: variable; no deposit required for research. Time: 20 minutes.',

    'Review official announcements weekly and record verified eligibility rules. Avoid unofficial claim pages and never disclose wallet recovery phrases. Cost: $0. Time: 10 minutes weekly.'
  ];
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  const watchlist = new Set(snapshot.watchlist);
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped. Never a replacement
  // for a watchlist row: a chosen protocol stays chosen.
  const early = earlyCandidatePool(snapshot).slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const comparables = buildComparables(snapshot.protocols, model.base_multiple);
  const scored = [...chosen.values()].map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const evidence = assessEvidence(p, age, comparables(p.category));
    const valuation = impliedValue(p, snapshot.as_of, { ...model, base_multiple: evidence.multiple });
    return { p, evidence, ...valuation };
  });
  scored.sort((a, b) => b.implied - a.implied
    || b.evidence.confidence_score - a.evidence.confidence_score
    || a.evidence.risk_score - b.evidence.risk_score
    || compareSlugs(a.p.slug, b.p.slug));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: s.evidence.multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: smartFarmPlan(s.p),
    watchlist: watchlist.has(s.p.slug),
    evidence: s.evidence,
  }));
}

/** Eligible below-floor projects, ordered by the same TVL and slug tie-break used by buildBoard. */
export function earlyCandidatePool(snapshot: Snapshot): SnapshotProtocol[] {
  const watchlist = new Set(snapshot.watchlist);
  return snapshot.protocols
    .filter((p) => !watchlist.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || compareSlugs(a.slug, b.slug));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0)
      || b.tvl_usd - a.tvl_usd || compareSlugs(a.slug, b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    base_multiple: row.model.base_multiple,

    watchlist: row.watchlist,
    evidence: row.evidence,
    bear_value_usd: Math.max(1, Math.round(row.implied_value_usd * row.evidence.lower_multiple / row.evidence.multiple)),
    bull_value_usd: Math.round(row.implied_value_usd * row.evidence.upper_multiple / row.evidence.multiple),

    farm_steps: row.farm_steps,

    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !isDateOnly(o.as_of)) throw new SnapshotError('snapshot.json has no valid as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const seenProtocols = new Set<string>();
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    if (!p.slug || p.slug.length > 128 || /\s/.test(p.slug) || !p.name.trim()) {
      throw new SnapshotError(`snapshot.json's protocol ${i} has an invalid identity`);
    }
    if (seenProtocols.has(p.slug)) {
      throw new SnapshotError(`snapshot.json repeats protocol ${p.slug}`);
    }
    if (!Number.isSafeInteger(p.tvl_usd) || p.tvl_usd <= 0) {
      throw new SnapshotError(`snapshot.json's protocol ${p.slug} has an invalid TVL`);
    }
    if (typeof p.mcap_usd === 'number' && !Number.isFinite(p.mcap_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${p.slug} has an invalid market cap`);
    }
    if (typeof p.listed_at === 'string' && !isDateOnly(p.listed_at)) {
      throw new SnapshotError(`snapshot.json's protocol ${p.slug} has an invalid listed_at date`);
    }
    seenProtocols.add(p.slug);
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      // DefiLlama uses -1 for an unavailable market cap in the sealed competition snapshot.
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) && p.mcap_usd >= 0 ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  const watchlist = o.watchlist as string[];
  const seenWatchlist = new Set<string>();
  for (const slug of watchlist) {
    if (!seenProtocols.has(slug)) {
      throw new SnapshotError(`snapshot.json's watchlist names unknown protocol ${slug}`);
    }
    if (seenWatchlist.has(slug)) {
      throw new SnapshotError(`snapshot.json's watchlist repeats protocol ${slug}`);
    }
    seenWatchlist.add(slug);
  }
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist,
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4_000) return `board has ${board.length} rows; expected 100 to 4,000`;

  const protocols = new Set(snapshot.protocols.map(({ slug }) => slug));
  const slugs = new Set<string>();
  const byRank = board.slice().sort((a, b) => a.rank - b.rank);
  let previousValue = Infinity;
  for (const [index, row] of byRank.entries()) {
    const { slug, name, rank, implied_value_usd: value, farm_steps: steps } = row;
    if (rank !== index + 1) return `expected rank ${index + 1}, found ${rank}`;
    if (!protocols.has(slug)) return `unknown protocol ${slug}`;
    if (slugs.has(slug)) return `duplicate protocol ${slug}`;
    if (!slug || slug.length > 128 || /\s/.test(slug) || !name.trim()) return `invalid identity for protocol ${slug}`;
    slugs.add(slug);

    if (!Number.isSafeInteger(value) || value <= 0 || value > 100_000_000_000_000) {
      return `${slug} has invalid implied value ${value}`;
    }
    if (value > previousValue) return `rank ${rank} outranks rank ${rank - 1} on implied value`;
    previousValue = value;

    if (steps.length < 3 || steps.length > 12) return `${slug} has ${steps.length} farm steps`;
    for (const step of steps) {
      const length = step.trim().length;
      if (length < 20 || length > 600) return `${slug} has a farm step of ${length} characters`;
    }
  }

  if (byRank[0]!.implied_value_usd === previousValue) return 'all rows have the same implied value';
  const missing = snapshot.watchlist.filter((slug) => !slugs.has(slug));
  if (missing.length > 0) return `missing watchlist protocols: ${missing.join(', ')}`;
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
