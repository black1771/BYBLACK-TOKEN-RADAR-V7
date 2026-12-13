import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { dataScript, type Snapshot, type SnapshotProtocol } from '../anchored/lib/model.ts';
import { buildDossier } from '../vendor/makefun-board.ts';
import { farmResearch } from './farm-research.ts';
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
  for (const [index, slug] of ['steakhouse-financial', 'veda', 'usdd', 'bittensor-dtao'].entries()) {
    protocols[101 + index] = { ...protocol(101 + index), slug, name: slug };
  }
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
  const { work, input, output, radar } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  assert.equal(checkPackage(input, output), 105);
  for (const slug of ['steakhouse-financial', 'veda', 'usdd', 'bittensor-dtao']) {
    const row = radar.discovery.find(entry => entry.slug === slug);
    assert.ok(row?.token_evidence_review, `fixture should carry research evidence for ${slug}`);
    assert.ok(farmResearch({ ...protocol(0), slug })?.sources.length);
  }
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
  assert.throws(() => checkPackage(input, output), /data.js contains invalid JSON/);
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
  assert.throws(() => checkPackage(input, output), /missing required file: dashboard\/query\.js/);
});

test('rejects a risk summary that disagrees with its valuation bound', t => {
  const { work, input, output, radar } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  radar.rows[0]!.review.downside_percent += 1;
  writeFileSync(join(output, 'data.js'), dataScript(radar));
  assert.throws(() => checkPackage(input, output), { name: 'AssertionError' });
});

test('rejects missing package files, malformed JSON and invalid package schemas', t => {
  const { work, input, output } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));

  const boardFile = join(output, 'board.json');
  const board = readFileSync(boardFile);
  rmSync(boardFile);
  assert.throws(() => checkPackage(input, output), /missing required file: board.json/);
  writeFileSync(boardFile, '{');
  assert.throws(() => checkPackage(input, output), /board.json is not valid JSON/);
  writeFileSync(boardFile, JSON.stringify({ rows: {} }));
  assert.throws(() => checkPackage(input, output), /board.json has an invalid schema/);
  writeFileSync(boardFile, board);

  const dossierFile = join(output, 'dossier.json');
  const dossier = readFileSync(dossierFile);
  writeFileSync(dossierFile, '{');
  assert.throws(() => checkPackage(input, output), /dossier.json is not valid JSON/);
  writeFileSync(dossierFile, JSON.stringify({ schema: 'unsupported/v0' }));
  assert.throws(() => checkPackage(input, output), /dossier.json has an unsupported schema/);
  writeFileSync(dossierFile, dossier);
});

test('rejects duplicate board identifiers, invalid ranks and category drift', t => {
  const { work, input, output, board } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const boardFile = join(output, 'board.json');

  const duplicate = board.map(row => ({ ...row }));
  duplicate[1]!.slug = duplicate[0]!.slug;
  writeFileSync(boardFile, JSON.stringify({ rows: duplicate }));
  assert.throws(() => checkPackage(input, output), /duplicate protocol/);

  writeFileSync(boardFile, JSON.stringify({ rows: board.map((row, index) => ({ ...row, rank: index === 1 ? 1 : row.rank })) }));
  assert.throws(() => checkPackage(input, output), /expected rank 2/);

  writeFileSync(boardFile, JSON.stringify({ rows: board.map((row, index) => index === 0 ? { ...row, category: 'Unknown category' } : row) }));
  assert.throws(() => checkPackage(input, output), /differs from the snapshot-derived V7 board/);
});

test('rejects broken dashboard references and missing protocol research evidence', t => {
  const { work, input, output, radar } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const dataFile = join(output, 'data.js');
  const original = dataScript(radar);

  const missingResearch = structuredClone(radar);
  const veda = missingResearch.discovery.find(row => row.slug === 'veda')!;
  veda.token_evidence_review = null;
  writeFileSync(dataFile, dataScript(missingResearch));
  assert.throws(() => checkPackage(input, output), /missing research evidence for veda/);

  const duplicateDiscovery = structuredClone(radar);
  duplicateDiscovery.discovery[1] = { ...duplicateDiscovery.discovery[1]!, slug: duplicateDiscovery.discovery[0]!.slug };
  writeFileSync(dataFile, dataScript(duplicateDiscovery));
  assert.throws(() => checkPackage(input, output), /discovery repeats protocol/);

  const missingReference = structuredClone(radar);
  missingReference.discovery = missingReference.discovery.filter(row => row.slug !== 'fixture-2');
  writeFileSync(dataFile, dataScript(missingReference));
  assert.throws(() => checkPackage(input, output), /discovery ledger does not cover the snapshot/);

  writeFileSync(dataFile, original);
  const htmlFile = join(output, 'dashboard', 'index.html');
  const html = readFileSync(htmlFile, 'utf8');
  writeFileSync(htmlFile, html.replace('<script src="validation.js"></script>', ''));
  assert.throws(() => checkPackage(input, output), /does not load validation\.js/);
});

test('rejects invalid farm_steps bounds and oversized dossier', t => {
  const { work, input, output, board } = fixture();
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const boardFile = join(output, 'board.json');
  const originalBoard = readFileSync(boardFile);

  const shortStepBoard = board.map((row, index) =>
    index === 0 ? { ...row, farm_steps: ['short', 'also short', 'tiny'] } : row);
  writeFileSync(boardFile, JSON.stringify({ rows: shortStepBoard }));
  assert.throws(() => checkPackage(input, output), /farm_step outside 20\.\.600 chars/);

  const tooFewStepsBoard = board.map((row, index) =>
    index === 0 ? { ...row, farm_steps: row.farm_steps.slice(0, 2) } : row);
  writeFileSync(boardFile, JSON.stringify({ rows: tooFewStepsBoard }));
  assert.throws(() => checkPackage(input, output), /must have 3-12 farm_steps/);

  writeFileSync(boardFile, originalBoard);
  writeFileSync(join(output, 'dossier.json'), 'x'.repeat(1_572_865));
  assert.throws(() => checkPackage(input, output), /exceeds 1\.5 MiB/);
});
