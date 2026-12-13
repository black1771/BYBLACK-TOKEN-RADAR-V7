import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSnapshot, type BoardRow, type Snapshot } from '../anchored/lib/model.ts';
import { buildDossier } from '../vendor/makefun-board.ts';

const SAFE_ENTRY_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export const GATE_LIMITS = {
  dashboardMaxFiles: 400,
  dashboardMaxBytes: 4 * 1024 * 1024,
  boardMinRows: 100,
  boardMaxRows: 4000,
  boardMaxBytes: 8 * 1024 * 1024,
  maxImpliedValueUsd: 100_000_000_000_000,
  farmStepsMin: 3,
  farmStepsMax: 12,
  farmStepMinChars: 20,
  farmStepMaxChars: 600,
  screenshotsMin: 3,
  screenshotsMax: 4,
  screenshotMaxBytes: 512 * 1024,
  screenshotMinShortSide: 800,
  screenshotMaxLongSide: 1440,
  dossierMaxBytes: 1_572_864,
  dossierTextMaxBytes: 65_536,
} as const;

export interface GateCheckResult {
  name:
    | 'dashboard_files'
    | 'board_file'
    | 'sorted_by_value'
    | 'coverage'
    | 'farm_steps'
    | 'screenshots'
    | 'dossier_matches';
  ok: boolean;
  detail: string;
}

export interface GateAuditReport {
  passed: boolean;
  checks: GateCheckResult[];
}

function collectDashboardFiles(rootDir: string, currentDir = rootDir): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (!SAFE_ENTRY_NAME.test(entry.name)) {
      throw new Error(`invalid dashboard entry name: ${relative(rootDir, join(currentDir, entry.name))}`);
    }
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectDashboardFiles(rootDir, fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    } else {
      throw new Error(`non-regular dashboard entry: ${relative(rootDir, fullPath)}`);
    }
  }
  return results.sort();
}

function findDisallowedNetworkRef(filePath: string, content: string): string | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    const attrPattern = /\b(?:href|src|action|poster|data|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
    for (const match of content.matchAll(attrPattern)) {
      const value = match[1] ?? match[2] ?? match[3] ?? '';
      if (/https?:\/\//i.test(value)) return `HTML attribute references network URL: ${filePath}`;
    }
    const stylePattern = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
    for (const match of content.matchAll(stylePattern)) {
      if (/https?:\/\//i.test(match[1] ?? '')) return `HTML <style> block references network URL: ${filePath}`;
    }
    const scriptPattern = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    for (const match of content.matchAll(scriptPattern)) {
      const body = match[1] ?? '';
      if (/\bimport\b[\s\S]*?["']https?:\/\//i.test(body)) {
        return `inline <script> imports network URL: ${filePath}`;
      }
    }
    return null;
  }

  if (lower.endsWith('.css')) {
    const stripped = content.replace(/\/\*[\s\S]*?\*\//g, '');
    if (/https?:\/\//i.test(stripped)) return `CSS file references network URL: ${filePath}`;
    return null;
  }

  if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
    const importPatterns = [
      /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["']https?:\/\/[^'"]*["']/i,
      /\bimport\s*\(\s*["']https?:\/\/[^'"]*["']\s*\)/i,
      /\brequire\s*\(\s*["']https?:\/\/[^'"]*["']\s*\)/i,
    ];
    if (importPatterns.some(pattern => pattern.test(content))) {
      return `JavaScript module specifier references network URL: ${filePath}`;
    }
  }
  return null;
}

/**
 * Audit the generated `dashboard/` directory against competition file, size, and offline-rendering rules.
 */
export function auditDashboardDirectory(outputDir: string): GateCheckResult {
  const dashboardDir = join(outputDir, 'dashboard');
  let files: string[];
  try {
    if (!statSync(dashboardDir).isDirectory()) {
      return { name: 'dashboard_files', ok: false, detail: 'dashboard/ is not a directory' };
    }
    files = collectDashboardFiles(dashboardDir);
  } catch (error) {
    return {
      name: 'dashboard_files',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }

  if (files.length > GATE_LIMITS.dashboardMaxFiles) {
    return { name: 'dashboard_files', ok: false, detail: `dashboard/ has ${files.length} files (max ${GATE_LIMITS.dashboardMaxFiles})` };
  }

  let totalBytes = 0;
  let hasIndex = false;
  let hasCss = false;
  let hasJs = false;

  for (const filePath of files) {
    const rel = relative(dashboardDir, filePath);
    const size = statSync(filePath).size;
    totalBytes += size;
    if (rel === 'index.html') hasIndex = true;
    if (rel.endsWith('.css')) hasCss = true;
    if (rel.endsWith('.js')) hasJs = true;

    const text = readFileSync(filePath, 'utf8');
    const networkRef = findDisallowedNetworkRef(rel, text);
    if (networkRef) {
      return { name: 'dashboard_files', ok: false, detail: networkRef };
    }
  }

  if (totalBytes > GATE_LIMITS.dashboardMaxBytes) {
    return { name: 'dashboard_files', ok: false, detail: `dashboard/ exceeds 4 MiB (${totalBytes} bytes)` };
  }
  if (!hasIndex || !hasCss || !hasJs) {
    return { name: 'dashboard_files', ok: false, detail: 'dashboard/ must include index.html, at least one .css, and one .js file' };
  }

  return { name: 'dashboard_files', ok: true, detail: `${files.length} files, ${totalBytes} bytes` };
}

function readBoardRows(outputDir: string): { rows: BoardRow[]; bytes: number } {
  const boardPath = join(outputDir, 'board.json');
  const raw = readFileSync(boardPath);
  if (raw.length > GATE_LIMITS.boardMaxBytes) {
    throw new Error(`board.json exceeds 8 MiB (${raw.length} bytes)`);
  }
  const parsed = JSON.parse(raw.toString('utf8')) as unknown;
  const rows = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' && 'rows' in parsed && Array.isArray(parsed.rows) ? parsed.rows : null);
  if (!rows) {
    throw new Error('board.json must be a rows array or an object with a rows array');
  }
  return { rows: rows as BoardRow[], bytes: raw.length };
}

function parsePngDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (bytes.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function parseJpegDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1]!;
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 4 > bytes.length) break;
    const segmentLength = bytes.readUInt16BE(offset + 2);
    if (segmentLength < 2) break;
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7);
    if (isSof && offset + 9 <= bytes.length) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + segmentLength;
  }
  return null;
}

/**
 * Audit the generated `screenshots/` directory for count, file size, format, and dimension bounds.
 */
export function auditScreenshotsDirectory(outputDir: string): GateCheckResult {
  const dir = join(outputDir, 'screenshots');
  try {
    if (!statSync(dir).isDirectory()) {
      return { name: 'screenshots', ok: false, detail: 'screenshots/ is not a directory' };
    }
    const names = readdirSync(dir).filter(name => !name.startsWith('.')).sort();
    if (names.length < GATE_LIMITS.screenshotsMin || names.length > GATE_LIMITS.screenshotsMax) {
      return { name: 'screenshots', ok: false, detail: `expected 3-4 screenshots, found ${names.length}` };
    }
    for (const name of names) {
      if (!SAFE_ENTRY_NAME.test(name) || !/\.(png|jpe?g)$/i.test(name)) {
        return { name: 'screenshots', ok: false, detail: `invalid screenshot filename: ${name}` };
      }
      const bytes = readFileSync(join(dir, name));
      if (bytes.length > GATE_LIMITS.screenshotMaxBytes) {
        return { name: 'screenshots', ok: false, detail: `${name} exceeds 512 KiB (${bytes.length} bytes)` };
      }
      const dims = name.toLowerCase().endsWith('.png') ? parsePngDimensions(bytes) : parseJpegDimensions(bytes);
      if (!dims || dims.width <= 0 || dims.height <= 0) {
        return { name: 'screenshots', ok: false, detail: `${name} is not a valid PNG/JPEG image` };
      }
      const shortSide = Math.min(dims.width, dims.height);
      const longSide = Math.max(dims.width, dims.height);
      if (shortSide < GATE_LIMITS.screenshotMinShortSide || longSide > GATE_LIMITS.screenshotMaxLongSide) {
        return {
          name: 'screenshots',
          ok: false,
          detail: `${name} dimensions ${dims.width}x${dims.height} violate 800..1440 bounds`,
        };
      }
    }
    return { name: 'screenshots', ok: true, detail: `${names.length} valid images` };
  } catch (error) {
    return { name: 'screenshots', ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Audit `dossier.json` against the size cap and reproducible `buildDossier` output.
 */
export function auditDossierFile(outputDir: string): GateCheckResult {
  const dossierPath = join(outputDir, 'dossier.json');
  try {
    const actual = readFileSync(dossierPath);
    if (actual.length > GATE_LIMITS.dossierMaxBytes) {
      return { name: 'dossier_matches', ok: false, detail: `dossier.json exceeds 1.5 MiB (${actual.length} bytes)` };
    }
    const expected = Buffer.from(buildDossier(outputDir, { text_max_bytes: GATE_LIMITS.dossierTextMaxBytes }));
    if (!actual.equals(expected)) {
      return { name: 'dossier_matches', ok: false, detail: 'dossier.json does not match buildDossier output' };
    }
    return { name: 'dossier_matches', ok: true, detail: `${actual.length} bytes` };
  } catch (error) {
    return { name: 'dossier_matches', ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

function auditBoardChecks(rows: BoardRow[], bytes: number, snapshot: Snapshot): GateCheckResult[] {
  const snapshotSlugs = new Set(snapshot.protocols.map(protocol => protocol.slug));
  const seenSlugs = new Set<string>();
  const rankMap = new Map<number, number>();
  let boardError: string | null = null;
  let farmError: string | null = null;

  if (rows.length < GATE_LIMITS.boardMinRows || rows.length > GATE_LIMITS.boardMaxRows) {
    boardError = `board row count ${rows.length} is outside 100..4000`;
  }

  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== 'object') {
      boardError ??= `row ${index} is not an object`;
      continue;
    }
    if (typeof row.slug !== 'string' || row.slug.length < 1 || row.slug.length > 128 || /\s/.test(row.slug) || !snapshotSlugs.has(row.slug)) {
      boardError ??= `row ${index} has unknown or invalid slug ${String(row.slug)}`;
    } else if (seenSlugs.has(row.slug)) {
      boardError ??= `duplicate slug ${row.slug}`;
    } else {
      seenSlugs.add(row.slug);
    }

    if (typeof row.name !== 'string' || !row.name.trim()) {
      boardError ??= `row ${index} has empty name`;
    }
    if (!Number.isSafeInteger(row.rank) || row.rank < 1 || row.rank > rows.length) {
      boardError ??= `row ${index} has invalid rank ${row.rank}`;
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > GATE_LIMITS.maxImpliedValueUsd) {
      boardError ??= `row ${index} has invalid implied_value_usd ${row.implied_value_usd}`;
    } else if (Number.isSafeInteger(row.rank)) {
      if (rankMap.has(row.rank)) {
        boardError ??= `duplicate rank ${row.rank}`;
      } else {
        rankMap.set(row.rank, row.implied_value_usd);
      }
    }

    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < GATE_LIMITS.farmStepsMin || row.farm_steps.length > GATE_LIMITS.farmStepsMax) {
      farmError ??= `row ${row.slug} must have 3-12 farm_steps`;
    } else {
      for (const step of row.farm_steps) {
        const trimmed = typeof step === 'string' ? step.trim() : '';
        if (trimmed.length < GATE_LIMITS.farmStepMinChars || trimmed.length > GATE_LIMITS.farmStepMaxChars) {
          farmError ??= `row ${row.slug} has farm_step outside 20..600 chars (${trimmed.length})`;
          break;
        }
      }
    }
  }

  let sortError: string | null = null;
  const distinctValues = new Set<number>();
  let previousValue = Infinity;
  for (let rank = 1; rank <= rows.length; rank++) {
    const value = rankMap.get(rank);
    if (value === undefined) {
      sortError ??= `missing rank ${rank}`;
      break;
    }
    if (value > previousValue) {
      sortError ??= `implied_value_usd rises at rank ${rank} (${value} > ${previousValue})`;
      break;
    }
    previousValue = value;
    distinctValues.add(value);
  }
  if (!sortError && rows.length >= 2 && distinctValues.size < 2) {
    sortError = 'all rows share the same implied_value_usd';
  }

  const missingWatchlist = snapshot.watchlist.filter(slug => !seenSlugs.has(slug));
  const coverageOk = missingWatchlist.length === 0;

  return [
    {
      name: 'board_file',
      ok: boardError === null,
      detail: boardError ?? `${rows.length} rows, ${bytes} bytes`,
    },
    {
      name: 'sorted_by_value',
      ok: sortError === null,
      detail: sortError ?? `ranks 1..${rows.length} non-increasing (${distinctValues.size} distinct values)`,
    },
    {
      name: 'coverage',
      ok: coverageOk,
      detail: coverageOk
        ? `${snapshot.watchlist.length}/${snapshot.watchlist.length} watchlist protocols covered`
        : `missing watchlist slugs: ${missingWatchlist.slice(0, 5).join(', ')}`,
    },
    {
      name: 'farm_steps',
      ok: farmError === null,
      detail: farmError ?? `all ${rows.length} rows have 3-12 valid farm steps`,
    },
  ];
}

/**
 * Run all 7 local competition-gate checks on a generated output directory.
 */
export function auditOutputPackage(snapshotPath: string, outputDir: string): GateAuditReport {
  const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const dashboard = auditDashboardDirectory(outputDir);
  let boardChecks: GateCheckResult[];
  try {
    const { rows, bytes } = readBoardRows(outputDir);
    boardChecks = auditBoardChecks(rows, bytes, snapshot);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    boardChecks = [
      { name: 'board_file', ok: false, detail: message },
      { name: 'sorted_by_value', ok: false, detail: 'board.json unreadable' },
      { name: 'coverage', ok: false, detail: 'board.json unreadable' },
      { name: 'farm_steps', ok: false, detail: 'board.json unreadable' },
    ];
  }
  const screenshots = auditScreenshotsDirectory(outputDir);
  const dossier = auditDossierFile(outputDir);
  const checks = [dashboard, ...boardChecks, screenshots, dossier];
  return {
    passed: checks.every(check => check.ok),
    checks,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [snapshotPath, outputDir] = process.argv.slice(2);
  if (!snapshotPath || !outputDir) {
    throw new Error('Usage: tsx v7/gate-audit.ts <snapshot.json> <output-directory>');
  }
  const report = auditOutputPackage(snapshotPath, outputDir);
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
}
