import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { dataScript, type Snapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';
import { buildDossier } from '../vendor/makefun-board.ts';
import { checkPackage } from './package-check.ts';
import { buildV7 } from './radar.ts';

const project = fileURLToPath(new URL('../', import.meta.url));
const runs = join(project, '.runs');
const dossierOptions = { text_max_bytes: 65_536 };

function protocol(i: number): SnapshotProtocol {
  return {
    slug: 'fixture-' + i,
    name: 'Protocol ' + i,
    tvl_usd: 1_000_000 + i * 100_000,
    category: 'Lending',
    chains: ['Ethereum'],
    change_7d: null,
    mcap_usd: null,
    listed_at: null,
    gecko_id: null,
    symbol: null,
  };
}

function fixture() {
  mkdirSync(runs, { recursive: true });
  const work = mkdtempSync(join(runs, 'package-test-'));
  const output = join(work, 'output');
  const input = join(work, 'snapshot.json');
  const protocols = Array.from({ length: 105 }, (_, i) => protocol(i));
  const snapshot: Snapshot = {
    as_of: '2026-11-14', source: 'local test fixture',
    floor_usd: 50_000_000, protocols, watchlist: ['fixture-0'],
  };
  const { board, radar } = buildV7(snapshot);
  mkdirSync(output);
  cpSync(join(project, 'dashboard'), join(output, 'dashboard'), { recursive: true });
  cpSync(join(project, 'screenshots'), join(output, 'screenshots'), { recursive: true });
  writeFileSync(input, JSON.stringify(snapshot));
  writeFileSync(join(output, 'board.json'), JSON.stringify({ rows: board }));
  writeFileSync(join(output, 'data.js'), dataScript(radar));
  writeFileSync(join(output, 'dossier.json'), buildDossier(output, dossierOptions));
  return { work, input, output, board, radar };
}

test('accepts a consistent local package and rejects a dossier that does not match its assets', t => {
  const { work, input, output } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  assert.equal(checkPackage(input, output), 105);
  const file = join(output, 'dashboard', 'query.js');
  writeFileSync(file, readFileSync(file, 'utf8') + '\n// Changed after dossier creation.\n');
  assert.throws(() => checkPackage(input, output));
});

test('rejects altered rendered valuations and executable content outside the data assignment', t => {
  const { work, input, output, radar } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const data = join(output, 'data.js');
  radar.rows[0]!.implied_value_usd++;
  writeFileSync(data, dataScript(radar));
  assert.throws(() => checkPackage(input, output), { name: 'AssertionError' });
  writeFileSync(data, 'window.RADAR={}; globalThis.unexpected=true;');
  assert.throws(() => checkPackage(input, output), SyntaxError);
});

test('rejects prohibited external assets and missing watchlist rows', t => {
  const { work, input, output, board } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const file = join(output, 'dashboard', 'app.css');
  writeFileSync(file, '@import "https://example.invalid/style.css";');
  assert.throws(() => checkPackage(input, output), /external URL/);
  const rows = board.filter(row => row.slug !== 'fixture-0').map((row, i) => ({ ...row, rank: i + 1 }));
  writeFileSync(join(output, 'board.json'), JSON.stringify({ rows }));
  assert.throws(() => checkPackage(input, output), /missing watchlist/);
});

test('rejects invalid capture dimensions and incomplete dashboard assets', t => {
  const { work, input, output } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const screenshot = join(output, 'screenshots', '1-board.png');
  const original = readFileSync(screenshot);
  const tooSmall = Buffer.from(original);
  tooSmall.writeUInt32BE(799, 20);
  writeFileSync(screenshot, tooSmall);
  assert.throws(() => checkPackage(input, output), /unsupported dimensions/);
  writeFileSync(screenshot, original);
  rmSync(join(output, 'dashboard', 'query.js'));
  assert.throws(() => checkPackage(input, output), /missing dashboard asset query\.js/);
});

test('rejects a risk summary that disagrees with its valuation bound', t => {
  const { work, input, output, radar } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  radar.rows[0]!.review.downside_percent += 1;
  writeFileSync(join(output, 'data.js'), dataScript(radar));
  assert.throws(() => checkPackage(input, output), { name: 'AssertionError' });
});
