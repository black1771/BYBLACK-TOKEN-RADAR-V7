import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const [output, captures, baseline] = process.argv.slice(2);
if (!output || !captures) throw new Error('Usage: node v7/browser-check.mjs <preview> <capture-dir> [baseline-output]');
mkdirSync(captures, { recursive: true });
const profile = mkdtempSync(resolve(captures, 'browser-profile-'));
const browser = spawn(process.env.RADAR_CHROME ?? 'google-chrome', [
  '--headless', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
  '--disable-dev-shm-usage', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] });

const pending = new Map();
let nextId = 0;
let sessionId;
let socket;
function send(method, params = {}, attached = true) {
  const id = ++nextId;
  return new Promise((resolveCall, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Browser call timed out: ' + method));
    }, 15000);
    pending.set(id, { resolveCall, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(attached && sessionId ? { sessionId } : {}) }));
  });
}

async function connect() {
  const address = join(profile, 'DevToolsActivePort');
  for (let retry = 0; retry < 300 && !existsSync(address); retry++) {
    if (browser.exitCode !== null) throw new Error('Chrome exited before opening its QA connection.');
    await delay(100);
  }
  const [port, pathname] = readFileSync(address, 'utf8').trim().split('\n');
  socket = new WebSocket('ws://127.0.0.1:' + port + pathname);
  await new Promise((ready, reject) => {
    socket.addEventListener('open', ready, { once: true });
    socket.addEventListener('error', () => reject(new Error('Chrome QA connection failed')), { once: true });
  });
  socket.addEventListener('message', event => {
    const entry = JSON.parse(event.data);
    const callback = pending.get(entry.id);
    if (!callback) return;
    pending.delete(entry.id);
    clearTimeout(callback.timer);
    if (entry.error) callback.reject(new Error(entry.error.message));
    else callback.resolveCall(entry.result);
  });
}

async function evaluate(expression) {
  const response = await send('Runtime.evaluate', { expression, returnByValue: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? 'Browser evaluation failed');
  return response.result.value;
}
async function awaitCondition(condition) {
  for (let retry = 0; retry < 50; retry++) {
    if (await evaluate(condition)) return;
    await delay(100);
  }
  throw new Error('Page condition was not reached: ' + condition);
}
async function open(directory, hash = '') {
  const url = pathToFileURL(resolve(directory, 'dashboard/index.html')).href + hash;
  await send('Page.navigate', { url });
  await awaitCondition("window.location.href === " + JSON.stringify(url)
    + " && document.querySelector('main')?.getAttribute('aria-busy') === 'false'");
}
async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  writeFileSync(join(captures, name), Buffer.from(data, 'base64'));
}
function viewport(width, height, mobile = false) {
  return send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
}

try {
  await connect();
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }, false);
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }, false));
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
  await viewport(1400, 900);

  if (baseline) {
    await open(baseline);
    assert.equal(await evaluate('window.RADAR.rows.length'), 195);
    assert.equal(await evaluate('typeof window.RadarScenario'), 'undefined');
    assert.equal(await evaluate('document.querySelectorAll("[data-view]").length'), 0);
  }
  await open(output);
  assert.equal(await evaluate('window.RADAR.discovery.length'), 758);
  assert.equal(await evaluate('window.RADAR.rows.length'), 195);
  assert.equal(await evaluate('window.RADAR.watchlist_size'), 40);
  await screenshot('1-board.png');
  await evaluate('document.querySelector(".leading-decision button").click()');
  await awaitCondition("document.querySelector('dialog')?.open");
  assert.equal(await evaluate("document.querySelector('.detail-decision h3').textContent"), 'First farm decision');
  assert.ok(await evaluate("document.querySelector('.detail-decision').getBoundingClientRect().bottom < innerHeight"));
  assert.equal(await evaluate("document.querySelectorAll('.factor-grid > div').length"), 6);
  await screenshot('2-detail.png');

  await evaluate("Array.from(document.querySelectorAll('.detail-actions button'))[1].click()");
  assert.equal(await evaluate("document.getElementById('compare-protocol-1').value"), await evaluate('window.RADAR.rows[0].slug'));
  await evaluate(`Object.entries({ capital: 1000, fees: 10, minutes: 60, hourly: 20, reward: 50, lossPercent: 10 })
    .forEach(([key, value]) => {
      const field = document.getElementById('scenario-0-' + key);
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })`);
  assert.match(await evaluate("document.querySelector('.scenario-outcome').textContent"), /Stress result with reward-\$80\.00/);
  assert.match(await evaluate("document.querySelector('.scenario-outcome').textContent"), /Reward to break even in stress\$130\.00/);
  assert.match(await evaluate("document.getElementById('comparison-summary').textContent"), /Scenario B.*\$80\.00/);
  await screenshot('comparison.png');
  await evaluate("const invalid = document.getElementById('scenario-0-lossPercent'); invalid.value = '120'; invalid.dispatchEvent(new Event('input'))");
  assert.match(await evaluate("document.getElementById('comparison-summary').textContent"), /valid inputs/);

  await evaluate("document.querySelector('[data-view=discovery]').click(); document.querySelector('.secondary-controls button').click()");
  assert.match(await evaluate("document.querySelector('.pagination [role=status]').textContent"), /1–30 of 32/);
  assert.equal(await evaluate("document.querySelectorAll('.ledger-row').length"), 30);
  await screenshot('3-filtered.png');
  await evaluate("document.querySelector('.pagination button:last-child').click()");
  assert.equal(await evaluate("document.querySelectorAll('.ledger-row').length"), 2);
  await evaluate("const search = document.getElementById('ledger-search'); search.value = 'nonexistent test record'; search.dispatchEvent(new Event('input'))");
  assert.match(await evaluate("document.querySelector('.pagination [role=status]').textContent"), /No matching records/);

  await viewport(390, 844, true);
  await send('Page.navigate', { url: 'about:blank' });
  await open(output, '#view=compare');
  assert.match(await evaluate("document.getElementById('compare-heading').textContent"), /Compare farm/);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.scenario-grid')).gridTemplateColumns.split(' ').length"), 1);
  assert.equal(await evaluate("performance.getEntriesByType('resource').every(entry => entry.name.startsWith('file:'))"), true);
  await screenshot('mobile.png');
  console.log('Browser checks passed for offline rendering, first farm decision, comparison math, candidate filtering and mobile layout.');
} finally {
  socket?.close();
  browser.kill();
}
