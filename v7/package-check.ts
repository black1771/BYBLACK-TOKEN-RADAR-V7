import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { boardIssue, parseSnapshot, type BoardRow, type Snapshot } from '../anchored/lib/model.ts';
import { buildDossier } from '../vendor/makefun-board.ts';
import { farmResearch } from './farm-research.ts';
import { buildV7 } from './radar.ts';

const maxBoardBytes = 8 * 1024 * 1024;
const maxDossierBytes = 1_572_864;
const maxImageBytes = 512 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const requiredDashboard = ['index.html', 'app.css', 'app.js', 'query.js', 'elite.js', 'scenario.js', 'validation.js'];
const requiredScreenshots = ['1-board.png', '2-detail.png', '3-filtered.png'];

function requiredFile(path: string, label: string): void {
  let isFile = false;
  try {
    isFile = statSync(path).isFile();
  } catch {
    // Use one package-level error for missing and unreadable required paths.
  }
  assert.ok(isFile, `missing required file: ${label}`);
}

function requiredDirectory(path: string, label: string): void {
  let isDirectory = false;
  try {
    isDirectory = statSync(path).isDirectory();
  } catch {
    // Use one package-level error for missing and unreadable required paths.
  }
  assert.ok(isDirectory, `missing required directory: ${label}`);
}

function readJson(path: string, label: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`${label} is not valid JSON: ${error.message}`);
    throw error;
  }
}

function checkImages(directory: string) {
  requiredDirectory(directory, 'screenshots/');
  const files = readdirSync(directory).sort();
  assert.deepEqual(files, requiredScreenshots, 'package should carry the board, detail and filtered PNG files');
  for (const name of files) {
    const png = readFileSync(join(directory, name));
    assert.ok(png.length <= maxImageBytes, name + ' exceeds the image budget');
    assert.ok(png.length >= 33 && png.subarray(0, 8).equals(pngSignature), name + ' is not PNG');
    assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR', name + ' is missing IHDR');
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.ok(Math.min(width, height) >= 800 && Math.max(width, height) <= 1440, name + ' has unsupported dimensions');
  }
}

function checkDashboard(root: string) {
  const directory = join(root, 'dashboard');
  requiredDirectory(directory, 'dashboard/');
  const files = readdirSync(directory).sort();
  for (const name of requiredDashboard) {
    requiredFile(join(directory, name), `dashboard/${name}`);
  }
  for (const name of files) {
    const text = readFileSync(join(directory, name), 'utf8');
    assert.doesNotMatch(text, /https?:\/\//i, 'external URL in dashboard asset ' + name);
  }
  const html = readFileSync(join(directory, 'index.html'), 'utf8');
  for (const asset of ['../data.js', 'app.css', 'query.js', 'scenario.js', 'elite.js', 'validation.js', 'app.js']) {
    assert.ok(html.includes(`"${asset}"`) || html.includes(`'${asset}'`), `dashboard/index.html does not load ${asset}`);
  }
}

function checkRenderedData(root: string, board: BoardRow[], snapshot: Snapshot, expected: ReturnType<typeof buildV7>['radar']) {
  const script = readFileSync(join(root, 'data.js'), 'utf8').trim();
  const prefix = 'window.RADAR=';
  assert.ok(script.startsWith(prefix) && script.endsWith(';'), 'unexpected dashboard data assignment');
  let data: unknown;
  try {
    data = JSON.parse(script.slice(prefix.length, -1)) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`data.js contains invalid JSON: ${error.message}`);
    throw error;
  }
  assert.ok(data && typeof data === 'object' && !Array.isArray(data), 'data.js has an invalid radar schema');
  const radar = data as ReturnType<typeof buildV7>['radar'];
  assert.ok(Array.isArray(radar.discovery), 'data.js is missing its discovery ledger');
  assert.equal(radar.discovery.length, snapshot.protocols.length, 'discovery ledger does not cover the snapshot');
  const discoveryBySlug = new Map<string, (typeof radar.discovery)[number]>();
  for (const row of radar.discovery) {
    assert.ok(row && typeof row === 'object' && typeof row.slug === 'string', 'data.js discovery contains an invalid row');
    assert.ok(!discoveryBySlug.has(row.slug), `data.js discovery repeats protocol ${row.slug}`);
    discoveryBySlug.set(row.slug, row);
  }
  for (const protocol of snapshot.protocols) {
    const research = farmResearch(protocol);
    if (!research) continue;
    const row = discoveryBySlug.get(protocol.slug);
    assert.ok(row, `data.js discovery is missing ${protocol.slug}`);
    const evidence = row.token_evidence_review;
    assert.ok(evidence && typeof evidence === 'object', `data.js is missing research evidence for ${protocol.slug}`);
    assert.ok(typeof evidence.checked_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(evidence.checked_on), `data.js has an invalid research date for ${protocol.slug}`);
    assert.ok(typeof evidence.note === 'string' && evidence.note.trim(), `data.js research note is empty for ${protocol.slug}`);
    assert.ok(Array.isArray(evidence.sources) && evidence.sources.length > 0, `data.js has no research sources for ${protocol.slug}`);
    for (const source of evidence.sources) {
      assert.ok(source && typeof source === 'object'
        && typeof source.label === 'string' && source.label.trim()
        && typeof source.url === 'string' && source.url.startsWith('https://')
        && typeof source.supports === 'string' && source.supports.trim(), `data.js has an invalid research source for ${protocol.slug}`);
    }
  }
  assert.ok(isDeepStrictEqual(radar, expected), 'dashboard data does not match the snapshot-derived V7 output');
  assert.equal(radar.as_of, snapshot.as_of);
  assert.equal(radar.watchlist_size, snapshot.watchlist.length);
  assert.equal(radar.board_size, board.length);
  assert.equal(radar.rows.length, board.length);
  const watchlist = new Set(snapshot.watchlist);
  for (const [index, row] of board.entries()) {
    const rendered = radar.rows[index]!;
    assert.equal(rendered.slug, row.slug);
    assert.equal(rendered.rank, row.rank);
    assert.equal(rendered.implied_value_usd, row.implied_value_usd);
    assert.equal(rendered.watchlist, watchlist.has(row.slug));
    assert.ok(rendered.bear_value_usd >= 1 && rendered.bear_value_usd <= row.implied_value_usd);
    assert.ok(rendered.bull_value_usd >= row.implied_value_usd);
    const expectedDownside = 100 * (1 - rendered.bear_value_usd / row.implied_value_usd);
    assert.equal(rendered.review.downside_percent, expectedDownside);
  }
}

export function checkPackage(input: string, output: string): number {
  for (const file of ['board.json', 'data.js', 'dossier.json']) requiredFile(join(output, file), file);
  requiredDirectory(output, 'package output');
  const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
  const boardFile = readFileSync(join(output, 'board.json'));
  assert.ok(boardFile.length <= maxBoardBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(boardFile.toString('utf8')) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`board.json is not valid JSON: ${error.message}`);
    throw error;
  }
  assert.ok(parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    && 'rows' in parsed && Array.isArray(parsed.rows), 'board.json has an invalid schema: expected an object with a rows array');
  const rows = parsed.rows as BoardRow[];
  for (const [index, row] of rows.entries()) {
    assert.ok(row && typeof row === 'object' && !Array.isArray(row), `board.json row ${index} is not an object`);
    assert.ok(typeof row.slug === 'string' && typeof row.name === 'string', `board.json row ${index} has an invalid identity`);
    assert.ok(Array.isArray(row.chains) && row.chains.every(chain => typeof chain === 'string')
      && Array.isArray(row.farm_steps) && row.farm_steps.every(step => typeof step === 'string'), `board.json row ${index} has an invalid schema`);
    assert.ok(row.farm_steps.length >= 3 && row.farm_steps.length <= 12, `board.json row ${index} must have 3-12 farm_steps`);
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      assert.ok(trimmed.length >= 20 && trimmed.length <= 600, `board.json row ${index} has farm_step outside 20..600 chars`);
    }
  }
  const issue = boardIssue(rows, snapshot);
  assert.equal(issue, null, issue ?? undefined);
  const expected = buildV7(snapshot);
  assert.ok(isDeepStrictEqual(rows, expected.board), 'board.json differs from the snapshot-derived V7 board');
  checkDashboard(output);
  checkRenderedData(output, rows, snapshot, expected.radar);
  checkImages(join(output, 'screenshots'));
  const dossierPath = join(output, 'dossier.json');
  const dossierBytes = readFileSync(dossierPath);
  assert.ok(dossierBytes.length <= maxDossierBytes, 'dossier.json exceeds 1.5 MiB competition limit');
  const dossier = readJson(dossierPath, 'dossier.json');
  assert.ok(dossier && typeof dossier === 'object' && !Array.isArray(dossier), 'dossier.json has an invalid schema');
  assert.equal((dossier as { schema?: unknown }).schema, 'makefun/dossier/v1', 'dossier.json has an unsupported schema');
  assert.ok(dossierBytes.equals(Buffer.from(buildDossier(output, { text_max_bytes: 65536 }))),
    'dossier.json differs from the reproducible package dossier');
  return rows.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node v7/package-check.ts <snapshot.json> <output-directory>');
  console.log('Local package checks passed for ' + checkPackage(input, output) + ' ranked rows.');
}
