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
