import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

type Row = {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank?: number;
  watchlist?: boolean;
  mcap_usd?: number;
  review?: { elevated_risk?: boolean; downside_percent?: number };
};

const sandbox = { window: {} as { RadarQuery: {
  read(hash: string): Record<string, unknown>;
  write(state: Record<string, unknown>): string;
  filter(rows: Row[], state: Record<string, unknown>): Row[];
  sort(rows: Row[], key: string, direction: number): Row[];
  clearFilters(state: Record<string, unknown>): Record<string, unknown>;
} }, URLSearchParams };
runInNewContext(readFileSync(new URL('../dashboard/query.js', import.meta.url), 'utf8'), sandbox);
const query = sandbox.window.RadarQuery;
const rows: Row[] = [
  { slug: 'one', name: 'Alpha', category: 'Lending', chains: ['Base'], rank: 1, watchlist: true, review: { elevated_risk: true, downside_percent: 81 } },
  { slug: 'two', name: 'Beta', category: 'Lending', chains: ['Base'], rank: 2, review: { downside_percent: 91 } },
  { slug: 'three', name: 'Gamma', category: 'Dexs', chains: ['Ethereum'], rank: 3 },
];

test('review, watchlist and search filters round-trip through a share link', () => {
  const state = query.read('#q=alpha+base&scope=watchlist&review=elevated_risk&sort=tvl&dir=desc');
  assert.equal(query.write(state), 'q=alpha+base&scope=watchlist&review=elevated_risk&sort=tvl&dir=desc');
  assert.deepEqual(query.filter(rows, state).map(row => row.slug), ['one']);
  assert.equal(query.read('#review=unsupported').review, 'all');
});

test('live market cap sorts with absent values last and stable ties', () => {
  const live = [{ ...rows[1]!, rank: undefined, mcap_usd: 5 }, { ...rows[0]!, rank: undefined, mcap_usd: 5 }];
  const missing = { ...rows[2]!, rank: undefined };
  assert.deepEqual(query.sort([...live, missing], 'market-cap', -1).map(row => row.slug), ['one', 'two', 'three']);
  assert.doesNotThrow(() => query.sort(live, 'risk', -1));
});

test('equal ranks use locale-independent slug ordering', () => {
  const tied = [
    { ...rows[0]!, slug: 'zeta', rank: 1 },
    { ...rows[1]!, slug: 'alpha', rank: 1 },
    { ...rows[2]!, slug: 'Alpha', rank: 1 },
  ];
  assert.deepEqual(query.sort(tied, 'rank', 1).map(row => row.slug), ['Alpha', 'alpha', 'zeta']);
});

test('category, chain, scope, risk and search filters compose without stale results', () => {
  const state = { q: 'alpha base', category: 'Lending', chain: 'Base', scope: 'watchlist', review: 'elevated_risk' };
  assert.deepEqual(query.filter(rows, state).map(row => row.slug), ['one']);
  state.q = 'gamma';
  assert.deepEqual(query.filter(rows, state), []);
  state.q = '';
  state.category = 'all';
  state.chain = 'all';
  state.scope = 'all';
  state.review = 'all';
  assert.deepEqual(query.filter(rows, state).map(row => row.slug), ['one', 'two', 'three']);
});

test('clearing filters resets only filters and preserves the current view and sort', () => {
  const state = query.read('#q=missing&category=Lending&chain=Base&scope=watchlist&review=elevated_risk&sort=name&dir=desc&view=compare');
  const cleared = query.clearFilters(state);
  assert.deepEqual(query.filter(rows, cleared).map(row => row.slug), ['one', 'two', 'three']);
  assert.equal(cleared.sort, 'name');
  assert.equal(cleared.dir, -1);
  assert.equal(cleared.view, 'compare');
  assert.equal(cleared.q, '');
});

test('rank and alphabetical sorting remain deterministic; invalid numeric values sort last', () => {
  const candidates = [
    { ...rows[0]!, name: 'Zulu', rank: 3, evidence: { risk_score: 10, confidence_score: 50 }, implied_value_usd: 10 },
    { ...rows[1]!, name: 'Alpha', rank: 1, evidence: { risk_score: Number.NaN, confidence_score: 20 }, implied_value_usd: Number.POSITIVE_INFINITY },
    { ...rows[2]!, name: 'Beta', rank: Number.NaN, evidence: { risk_score: 5, confidence_score: Number.NEGATIVE_INFINITY }, implied_value_usd: 20 },
    { ...rows[2]!, slug: 'missing', name: undefined as unknown as string, rank: undefined, evidence: {}, implied_value_usd: undefined },
  ];
  assert.deepEqual(query.sort(candidates, 'rank', 1).map(row => row.slug), ['two', 'one', 'missing', 'three']);
  assert.deepEqual(query.sort(candidates, 'name', 1).map(row => row.slug), ['two', 'three', 'one', 'missing']);
  assert.deepEqual(query.sort(candidates, 'risk', -1).map(row => row.slug), ['one', 'three', 'two', 'missing']);
  assert.deepEqual(query.sort(candidates, 'implied', -1).map(row => row.slug), ['three', 'one', 'two', 'missing']);
  assert.doesNotThrow(() => query.filter([rows[0]!, { ...rows[1]!, chains: undefined as unknown as string[], name: undefined as unknown as string }], { q: 'alpha' }));
});

test('dashboard describes missing token fields as an unverified snapshot record', () => {
  const page = readFileSync(new URL('../dashboard/app.js', import.meta.url), 'utf8');
  assert.match(page, /Candidate status means the snapshot records no token fields/);
  assert.match(page, /It does not prove that a token does not exist/);
  assert.match(page, /Conditional range '\s*\+/);
  assert.match(page, /Launch probability and campaign eligibility unknown/);
  assert.match(page, /\['pre-token', 'No token recorded'\]/);
  assert.match(page, /href: source\.url, target: '_blank', rel: 'noopener noreferrer'/);
  assert.match(page, /text: source\.supports/);
  assert.doesNotMatch(page, /\.innerHTML\s*=/);
  assert.match(page, /Token evidence conflict/);
  const discovery = readFileSync(new URL('../dashboard/elite.js', import.meta.url), 'utf8');
  assert.match(discovery, /Review token-record conflicts/);
  assert.match(discovery, /Early pool #/);
  assert.match(discovery, /TVL cut line/);
  assert.match(discovery, /row\.candidate_review/);
  assert.match(discovery, /source\.supports/);
  assert.match(discovery, /row\.token_evidence_review\?\.status !== 'token-record conflict'/);
  assert.match(discovery, /href: source\.url, target: '_blank', rel: 'noopener noreferrer'/);
});

test('validation summary converts held-out log error to a ratio factor and rejects invalid data', () => {
  const context = { window: {} as { RadarValidation?: {
    errorFactor(value: number): number | null;
    summarize(report: unknown): Record<string, number> | null;
    boardIssues(data: unknown, expectedSize: number): string[];
  } } };
  runInNewContext(readFileSync(new URL('../dashboard/validation.js', import.meta.url), 'utf8'), context);
  const validation = context.window.RadarValidation!;
  assert.ok(Math.abs(validation.errorFactor(Math.log(3))! - 3) < 1e-12);
  assert.equal(validation.errorFactor(-1), null);
  assert.equal(validation.errorFactor(Infinity), null);
  const summary = validation.summarize({
    peer_count: 30, family_count: 25,
    nested: {
      median_absolute_log_error: Math.log(3),
      reference_median_absolute_log_error: Math.log(4),
      peer_interval_coverage: 0.8,
    },
  })!;
  assert.equal(summary.peer_count, 30);
  assert.equal(summary.family_count, 25);
  assert.ok(Math.abs(summary.selected_error_factor! - 3) < 1e-12);
  assert.ok(Math.abs(summary.reference_error_factor! - 4) < 1e-12);
  assert.ok(Math.abs(summary.interval_coverage_percent! - 80) < 1e-12);
  assert.equal(validation.summarize({ nested: { peer_interval_coverage: 1.2 } }), null);
});

test('dashboard integrity rejects wrong board size, duplicate identifiers, rank drift and broken research links', () => {
  const context = { window: {} as { RadarValidation?: { boardIssues(data: unknown, expectedSize: number): string[] } } };
  runInNewContext(readFileSync(new URL('../dashboard/validation.js', import.meta.url), 'utf8'), context);
  const validation = context.window.RadarValidation!;
  const row = (rank: number, slug: string) => ({
    rank, slug, name: 'Protocol ' + rank, category: 'Lending', chains: ['Base'],
    evidence: { peer_count: 1, market_peer_count: 2, risk_score: 10, confidence_score: 80, risk_factors: [], confidence_gaps: [] },
    review: { elevated_risk: false, downside_percent: 50, upside_multiple: 2, observed_field_count: 3, observed_field_total: 5 },
    farm: {
      opportunity: 'Research only', opportunity_reason: 'A no-cost step is available.', first_step: 'Read official docs.',
      stop_when: 'Stop if terms are unclear.', deployment: 'Verify the network.', continue_when: 'Continue if verified.',
      exit_condition: 'Confirm exits.', capital_risk: 'No capital committed.',
      research: { note: 'Official documentation checked.', checked_on: '2026-12-12', sources: [{ label: 'Docs', supports: 'Official docs', url: 'https://example.org/docs' }] },
    },
    farm_steps: ['Read official docs.'],
    model_evidence: { reliability: 'Low confidence', size_value: 10, size_exponent: 1, category_multiplier: 1, momentum_multiplier: 1, age_multiplier: 1, category_peers: 1, market_peers: 2, outside_market_peer_tvl: false },
    valuation: { method: 'Peer estimate', interval_method: 'Peer range' }, risk_indicators: [],
    implied_value_usd: 10, bear_value_usd: 5, bull_value_usd: 20,
  });
  const board = {
    board_size: 2, rows: [row(1, 'one'), row(2, 'two')], category_validation: [], discovery: [], live: [],
    review_thresholds: { elevatedRisk: 60, minimumCategoryPeers: 3 }, validation: { selected: 'reference', candidates: [], nested: null },
  };
  assert.equal(validation.boardIssues(board, 2).length, 0);
  const invalid = {
    ...board,
    rows: [row(1, 'one'), {
      ...row(3, 'one'),
      farm: { research: { sources: [{ label: 'Docs', supports: 'Unsecured', url: 'javascript:alert(1)' }] } },
    }],
  };
  const issues = validation.boardIssues(invalid, 2).join(' ');
  assert.match(issues, /duplicate/);
  assert.match(issues, /inconsistent rank/);
  assert.match(issues, /broken research source/);
  assert.match(validation.boardIssues({ ...board, rows: [board.rows[0]] }, 2).join(' '), /row count/);
  const sparse = [row(1, 'one'), ,];
  assert.match(validation.boardIssues({ ...board, rows: sparse }, 2).join(' '), /row 2 is missing/);
});

test('mobile controls and dialog receive minimum touch size at mobile breakpoints', () => {
  const css = readFileSync(new URL('../dashboard/app.css', import.meta.url), 'utf8');
  assert.match(css, /@media\s*\(max-width:\s*740px\)[\s\S]*?min-height:\s*44px/);
  assert.match(css, /\.detail\s*\{\s*max-height:\s*calc\(100dvh - 1rem\)/);
  assert.match(css, /\.table-wrap\s*\{\s*overflow-x:\s*auto/);
  assert.match(css, /\.research-note\s*\{[\s\S]*?color:\s*#e5edf2\s*!important/);
  assert.match(css, /\.lede \.snapshot-caveat\s*\{[\s\S]*?color:\s*#e5edf2\s*!important/);
  assert.match(css, /@media\s*\(max-width:\s*740px\)[\s\S]*?\.top\s*\{\s*flex-direction:\s*column/);
  assert.match(css, /\.scenario-inputs\s*\{\s*grid-template-columns:\s*1fr/);
});
