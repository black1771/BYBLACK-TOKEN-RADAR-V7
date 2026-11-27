import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { boardIssue, parseSnapshot, type BoardRow, type Snapshot } from '../anchored/lib/model.ts';
import { buildDossier } from '../vendor/makefun-board.ts';

const maxBoardBytes = 8 * 1024 * 1024;
const maxImageBytes = 512 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

interface DashboardData {
  as_of: string;
  board_size: number;
  watchlist_size: number;
  rows: {
    slug: string;
    rank: number;
    implied_value_usd: number;
    bear_value_usd: number;
    bull_value_usd: number;
    watchlist: boolean;
    review: { downside_percent: number };
  }[];
}

function checkImages(directory: string) {
  const files = readdirSync(directory);
  assert.equal(files.length, 3, 'package should carry board, detail and filtered PNG files');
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
  const files = readdirSync(directory);
  for (const name of ['index.html', 'app.css', 'app.js', 'query.js', 'elite.js', 'scenario.js']) {
    assert.ok(files.includes(name), 'missing dashboard asset ' + name);
  }
  for (const name of files) {
    const text = readFileSync(join(directory, name), 'utf8');
    assert.doesNotMatch(text, /https?:\/\//i, 'external URL in dashboard asset ' + name);
  }
}

function checkRenderedData(root: string, board: BoardRow[], snapshot: Snapshot) {
  const script = readFileSync(join(root, 'data.js'), 'utf8').trim();
  const prefix = 'window.RADAR=';
  assert.ok(script.startsWith(prefix) && script.endsWith(';'), 'unexpected dashboard data assignment');
  const data = JSON.parse(script.slice(prefix.length, -1)) as DashboardData;
  assert.equal(data.as_of, snapshot.as_of);
  assert.equal(data.watchlist_size, snapshot.watchlist.length);
  assert.equal(data.board_size, board.length);
  assert.equal(data.rows.length, board.length);
  const watchlist = new Set(snapshot.watchlist);
  for (const [index, row] of board.entries()) {
    const rendered = data.rows[index]!;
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
  const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
  const boardFile = readFileSync(join(output, 'board.json'));
  assert.ok(boardFile.length <= maxBoardBytes);
  const parsed: unknown = JSON.parse(boardFile.toString('utf8'));
  assert.ok(parsed && typeof parsed === 'object' && 'rows' in parsed && Array.isArray(parsed.rows));
  const rows = parsed.rows as BoardRow[];
  assert.equal(boardIssue(rows, snapshot), null);
  checkDashboard(output);
  checkRenderedData(output, rows, snapshot);
  checkImages(join(output, 'screenshots'));
  assert.deepEqual(readFileSync(join(output, 'dossier.json')), Buffer.from(buildDossier(output, { text_max_bytes: 65536 })));
  return rows.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node v7/package-check.ts <snapshot.json> <output-directory>');
  console.log('Local package checks passed for ' + checkPackage(input, output) + ' ranked rows.');
}
