import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildDossier } from '../vendor/makefun-board.ts';
import { auditDashboardDirectory, auditDossierFile, auditOutputPackage, auditScreenshotsDirectory } from './gate-audit.ts';
import { buildV7 } from './radar.ts';

function samplePng(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    Buffer.from([0, 0, 0, 13]),
    Buffer.from('IHDR'),
    ihdr,
    Buffer.alloc(4),
  ]);
}

function makeSnapshot(protocolCount: number, watchlistCount: number) {
  const protocols = Array.from({ length: protocolCount }, (_, i) => ({
    slug: i === 0 ? 'proto-(000)' : `proto-${String(i).padStart(3, '0')}`,
    name: `Protocol ${i}`,
    category: i % 2 === 0 ? 'Lending' : 'Dexs',
    chains: ['Ethereum'],
    tvl_usd: i < watchlistCount ? 100_000_000 - i * 200_000 : 40_000_000 - i * 100_000,
    change_7d: i % 5,
    mcap_usd: i >= 140 ? (40_000_000 - i * 100_000) * 1.5 : null,
    listed_at: '2024-01-01',
    gecko_id: i >= 140 ? `gecko-${i}` : null,
    symbol: i >= 140 ? `SYM${i}` : null,
  }));
  const watchlist = protocols.slice(0, watchlistCount).map(p => p.slug);
  return {
    as_of: '2026-12-12',
    source: 'https://example.invalid/protocols',
    floor_usd: 50_000_000,
    watchlist,
    protocols,
  };
}

function writeValidPackage(dir: string, snapshotPath: string) {
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  const { board } = buildV7(snapshot);
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ rows: board }));
  mkdirSync(join(dir, 'dashboard'), { recursive: true });
  writeFileSync(join(dir, 'dashboard/index.html'), '<!doctype html><link rel="stylesheet" href="app.css"><script src="app.js"></script><p>https://docs.example.test is plain text</p>');
  writeFileSync(join(dir, 'dashboard/app.css'), '/* https://comment.example.test */ body { color: #111; }');
  writeFileSync(join(dir, 'dashboard/app.js'), '// https://comment.example.test\nconsole.log("ok");');
  mkdirSync(join(dir, 'screenshots'), { recursive: true });
  for (const name of ['1-board.png', '2-detail.png', '3-filtered.png']) {
    writeFileSync(join(dir, 'screenshots', name), samplePng(1280, 800));
  }
  writeFileSync(join(dir, 'dossier.json'), buildDossier(dir, { text_max_bytes: 65_536 }));
}

test('auditOutputPackage passes a valid package and allows URLs in plain text and comments', () => {
  const dir = mkdtempSync(join(tmpdir(), 'v7-gate-audit-'));
  try {
    const snapshotPath = join(dir, 'snapshot.json');
    writeFileSync(snapshotPath, JSON.stringify(makeSnapshot(160, 20)));
    const pkgDir = join(dir, 'pkg');
    mkdirSync(pkgDir, { recursive: true });
    writeValidPackage(pkgDir, snapshotPath);

    const report = auditOutputPackage(snapshotPath, pkgDir);
    assert.equal(report.passed, true, JSON.stringify(report.checks));
    assert.equal(report.checks.length, 7);
    assert.ok(report.checks.every(check => check.ok));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('auditDashboardDirectory rejects network URLs in HTML attributes, CSS, and JS imports', () => {
  const dir = mkdtempSync(join(tmpdir(), 'v7-gate-dash-'));
  try {
    mkdirSync(join(dir, 'dashboard'), { recursive: true });
    writeFileSync(join(dir, 'dashboard/index.html'), '<a href="https://evil.example">link</a>');
    writeFileSync(join(dir, 'dashboard/app.css'), 'body {}');
    writeFileSync(join(dir, 'dashboard/app.js'), 'console.log(1);');
    assert.equal(auditDashboardDirectory(dir).ok, false);

    writeFileSync(join(dir, 'dashboard/index.html'), '<p>clean</p>');
    writeFileSync(join(dir, 'dashboard/app.css'), 'body { background: url("https://evil.example/bg.png"); }');
    assert.equal(auditDashboardDirectory(dir).ok, false);

    writeFileSync(join(dir, 'dashboard/app.css'), 'body {}');
    writeFileSync(join(dir, 'dashboard/app.js'), 'import x from "https://evil.example/x.js";');
    assert.equal(auditDashboardDirectory(dir).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('auditOutputPackage detects rank ordering, constant valuations, watchlist gaps, and short farm steps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'v7-gate-board-'));
  try {
    const snapshotPath = join(dir, 'snapshot.json');
    writeFileSync(snapshotPath, JSON.stringify(makeSnapshot(160, 20)));
    const pkgDir = join(dir, 'pkg');
    mkdirSync(pkgDir, { recursive: true });
    writeValidPackage(pkgDir, snapshotPath);

    const parsed = JSON.parse(readFileSync(join(pkgDir, 'board.json'), 'utf8'));
    const badSortDir = join(dir, 'bad-sort');
    cpSync(pkgDir, badSortDir, { recursive: true });
    const swapped = parsed.rows.map((row: Record<string, unknown>) => ({ ...row }));
    swapped[0].implied_value_usd = 10;
    writeFileSync(join(badSortDir, 'board.json'), JSON.stringify({ rows: swapped }));
    const sortReport = auditOutputPackage(snapshotPath, badSortDir);
    assert.equal(sortReport.checks.find(c => c.name === 'sorted_by_value')?.ok, false);

    const badFarmDir = join(dir, 'bad-farm');
    cpSync(pkgDir, badFarmDir, { recursive: true });
    const shortSteps = parsed.rows.map((row: Record<string, unknown>, idx: number) =>
      idx === 0 ? { ...row, farm_steps: ['too short', 'also short', 'tiny'] } : row);
    writeFileSync(join(badFarmDir, 'board.json'), JSON.stringify({ rows: shortSteps }));
    const farmReport = auditOutputPackage(snapshotPath, badFarmDir);
    assert.equal(farmReport.checks.find(c => c.name === 'farm_steps')?.ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('auditScreenshotsDirectory and auditDossierFile enforce dimension and dossier integrity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'v7-gate-media-'));
  try {
    const snapshotPath = join(dir, 'snapshot.json');
    writeFileSync(snapshotPath, JSON.stringify(makeSnapshot(160, 20)));
    const pkgDir = join(dir, 'pkg');
    mkdirSync(pkgDir, { recursive: true });
    writeValidPackage(pkgDir, snapshotPath);

    assert.equal(auditScreenshotsDirectory(pkgDir).ok, true);
    assert.equal(auditDossierFile(pkgDir).ok, true);

    writeFileSync(join(pkgDir, 'screenshots/1-board.png'), samplePng(600, 800));
    assert.equal(auditScreenshotsDirectory(pkgDir).ok, false);

    writeFileSync(join(pkgDir, 'dossier.json'), '{"schema":"makefun/dossier/v1"}');
    assert.equal(auditDossierFile(pkgDir).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
