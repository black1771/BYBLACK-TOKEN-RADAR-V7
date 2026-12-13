import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, dataScript, parseSnapshot } from '../anchored/lib/model.ts';
import { buildV7 } from './radar.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };

interface Options {
  input: string;
  output: string;
  preview: boolean;
}

function options(args: string[]): Options {
  const result: Options = {
    input: '/input',
    output: process.env.MAKEFUN_OUTPUT_DIR ?? '/output',
    preview: false,
  };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!;
    if (argument === '--preview') {
      result.preview = true;
      continue;
    }
    const equals = argument.indexOf('=');
    const flag = equals < 0 ? argument : argument.slice(0, equals);
    if (flag !== '--input' && flag !== '--output') throw new Error(`unknown option ${flag}`);
    const value = equals < 0 ? args[++index] : argument.slice(equals + 1);
    if (!value || value.startsWith('--')) throw new Error(`${flag} requires a path`);
    if (flag === '--input') result.input = value;
    else result.output = value;
  }
  return result;
}

function dashboardAssets(): string[] {
  const directory = join(root, '..', 'dashboard');
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(html|css|js)$/.test(entry.name))
    .map((entry) => entry.name).sort();
  const required = ['index.html', 'app.css', 'app.js', 'query.js', 'elite.js', 'scenario.js', 'validation.js'];
  const missing = required.filter((file) => !files.includes(file));
  if (missing.length) throw new Error(`dashboard files missing: ${missing.join(', ')}`);
  return files;
}

function screenshotAssets(): string[] {
  const directory = join(root, '..', 'screenshots');
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.'))
    .map((entry) => {
      if (!entry.isFile() || !IMAGE_NAME.test(entry.name) || !/\.(png|jpe?g)$/i.test(entry.name)) {
        throw new Error(`invalid screenshot asset: ${entry.name}`);
      }
      if (statSync(join(directory, entry.name)).size > SCREENSHOT_CAPS.max_bytes) {
        throw new Error(`screenshot exceeds 512 KiB: ${entry.name}`);
      }
      return entry.name;
    }).sort();
  if (files.length !== 3) throw new Error('screenshots/ must hold the board, detail and filtered captures');
  return files;
}

function copyAssets(subdirectory: string, files: string[], output: string): void {
  const target = join(output, subdirectory);
  mkdirSync(target, { recursive: true });
  for (const file of files) {
    copyFileSync(join(root, '..', subdirectory, file), join(target, file));
  }
}

async function generate({ input, output, preview }: Options): Promise<void> {
  const inputFile = input.endsWith('.json') ? input : join(input, 'snapshot.json');
  if (!existsSync(inputFile)) throw new Error(`snapshot missing at ${inputFile}; pass --input <snapshot.json|directory>`);
  const outputDirectory = resolve(output);
  if ([resolve(root), resolve(root, '..')].includes(outputDirectory)) throw new Error('choose an output directory separate from the source');
  const inputPath = resolve(inputFile);
  const generatedFiles = ['board.json', 'data.js', 'dossier.json'];
  if (generatedFiles.some((file) => resolve(outputDirectory, file) === inputPath)) {
    throw new Error('output would overwrite the input snapshot; choose a separate output directory');
  }
  if (preview && ['dossier.json', 'screenshots'].some((file) => existsSync(join(output, file)))) {
    throw new Error('choose a preview directory without existing dossier or screenshots');
  }
  const vendorPath = new URL('../vendor/makefun-board.ts', import.meta.url);
  const vendor = preview ? undefined : await import(vendorPath.href);
  const dashboard = dashboardAssets();
  const screenshots = preview ? [] : screenshotAssets();
  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const { board, radar } = buildV7(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue) throw new Error(`board rejected: ${issue}`);

  const json = `${JSON.stringify({ rows: board })}\n`;
  if (Buffer.byteLength(json) > 8 * 1024 * 1024) throw new Error('board.json exceeds 8 MiB');
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'board.json'), json);
  writeFileSync(join(output, 'data.js'), dataScript(radar));
  copyAssets('dashboard', dashboard, output);
  if (vendor) {
    copyAssets('screenshots', screenshots, output);
    const dossier = vendor.buildDossier(output, {
      text_max_bytes: 65_536,
      screenshots: SCREENSHOT_CAPS,
      dashboard: DASHBOARD_CAPS,
    });
    writeFileSync(join(output, 'dossier.json'), dossier);
  }
  process.stdout.write(`token radar: ${board.length} ranked, ${snapshot.watchlist.length} watchlist, ${radar.early_size} early; ${preview ? 'preview' : 'dossier'} at ${output}\n`);
}

export async function runCli(args: string[] = process.argv.slice(2)): Promise<void> {
  try {
    await generate(options(args));
  } catch (error) {
    process.stderr.write(`token radar: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await runCli();
}
