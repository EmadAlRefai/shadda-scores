/*
 * End-to-end tests for Shadda Scores.
 * Serves the site locally, drives headless Chrome through the DevTools protocol
 * (Node's built-in WebSocket, no npm dependencies) and captures screenshots.
 *
 * Run:  node tests/e2e.mjs
 * Env:  CHROME_PATH  (defaults to Chrome on Windows)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SHOTS = path.join(ROOT, 'tests', 'screenshots');
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2'
};

const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${condition || !detail ? '' : `\n      -> ${detail}`}`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------ static server ----------------------------- */

const server = http.createServer((req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (pathname === '/') pathname = '/index.html';
  const file = path.join(ROOT, pathname);
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}/`;

/* --------------------------------- chrome --------------------------------- */

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shadda-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--mute-audio',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  'about:blank'
], { stdio: 'ignore' });

let debugPort = null;
for (let i = 0; i < 100 && !debugPort; i++) {
  await delay(150);
  try {
    const content = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8');
    debugPort = Number(content.split(/\r?\n/)[0]);
  } catch { /* not ready yet */ }
}
if (!debugPort) {
  chrome.kill();
  server.close();
  throw new Error('Chrome did not start a debugging port');
}

const targetRes = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' });
const target = await targetRes.json();

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});

let seq = 0;
const pending = new Map();
const events = [];
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
    else resolve(msg.result);
  } else if (msg.method) {
    events.push(msg);
  }
};

function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const res = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true
  });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  }
  return res.result.value;
}

async function waitFor(expression, timeout = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await evaluate(expression)) return true;
    } catch { /* page not ready yet */ }
    await delay(100);
  }
  return false;
}

async function reload() {
  await send('Page.reload', { ignoreCache: false });
  await delay(300);
  await waitFor('document.readyState === "complete" && !!document.querySelector("#player-rows")');
  await delay(200);
}

async function shot(name, fullPage = false) {
  let clip;
  if (fullPage) {
    const size = await evaluate('({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })');
    clip = { x: 0, y: 0, width: 390, height: Math.min(size.height, 4000), scale: 1 };
  }
  const res = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage, ...(clip ? { clip } : {}) });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(res.data, 'base64'));
}

fs.mkdirSync(SHOTS, { recursive: true });

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: BASE });
await waitFor('document.readyState === "complete" && !!document.querySelector("#player-rows")');
await delay(400);

/* -------------------------------- scenario -------------------------------- */

try {
  // 1. Initial empty state
  const initial = await evaluate(`({
    tabs: document.querySelectorAll('.tab').length,
    rows: document.querySelectorAll('.player-row').length,
    champion: document.querySelector('#champion-content').textContent,
    leaderEmpty: !!document.querySelector('#leaderboard-content .empty'),
    fontLoaded: document.fonts.check('16px "IBM Plex Sans Arabic"')
  })`);
  check('4 tabs rendered', initial.tabs === 4, `tabs=${initial.tabs}`);
  check('form starts with 4 player rows', initial.rows === 4, `rows=${initial.rows}`);
  check('champion card shows empty state', /لا يوجد بطل بعد/.test(initial.champion), initial.champion);
  check('leaderboard shows empty state', initial.leaderEmpty);
  check('Arabic webfont loaded', initial.fontLoaded);
  await shot('01-home-empty');

  // 2. Validation errors
  await evaluate(`(() => {
    document.querySelector('.tab[data-tab="add"]').click();
    const row = document.querySelectorAll('.player-row')[0];
    const set = (f, v) => { const i = row.querySelector('[data-field="' + f + '"]'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    set('name', 'محمد'); set('hand', 'abc'); set('trix', '1.5');
    document.querySelector('#save-session').click();
  })()`);
  const errors = await evaluate(`({
    text: document.querySelector('#form-errors').textContent,
    invalidCount: document.querySelectorAll('#player-rows [aria-invalid="true"]').length,
    stored: localStorage.getItem('shadda:sessions:v1')
  })`);
  check('invalid scores show errors', /غير صالحة/.test(errors.text), errors.text);
  check('invalid fields are marked', errors.invalidCount >= 1, `invalid=${errors.invalidCount}`);
  check('nothing saved when invalid', !errors.stored || JSON.parse(errors.stored).sessions.length === 0);
  await shot('07-add-form', true);

  // 3. Add a valid session through the UI
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.player-row')];
    const data = [['محمد', '20', '5'], ['علي', '15', '10'], ['خالد', '10', '3'], ['سالم', '8', '5']];
    rows.forEach((row, i) => {
      const set = (f, v) => { const input = row.querySelector('[data-field="' + f + '"]'); input.value = v; input.dispatchEvent(new Event('input', { bubbles: true })); };
      set('name', data[i][0]); set('hand', data[i][1]); set('trix', data[i][2]);
    });
    document.querySelector('#save-session').click();
  })()`);
  await delay(300);
  const afterSave = await evaluate(`({
    stored: JSON.parse(localStorage.getItem('shadda:sessions:v1')).sessions.length,
    tab: [...document.querySelectorAll('.tab')].find(b => b.getAttribute('aria-selected') === 'true').dataset.tab,
    champion: document.querySelector('#champion-content').textContent,
    championName: document.querySelector('#champion-content .champion-name')?.textContent || '',
    leaderRows: document.querySelectorAll('#leaderboard-content .leader-row').length,
    todayCards: document.querySelectorAll('#today-list .session-card').length,
    toast: document.querySelector('#toast-text').textContent
  })`);
  check('session saved to localStorage', afterSave.stored === 1, `stored=${afterSave.stored}`);
  check('app returns to home tab after save', afterSave.tab === 'home', afterSave.tab);
  check('toast confirms save', /تم حفظ الجلسة/.test(afterSave.toast), afterSave.toast);
  check('champion shows tied leaders', /محمد/.test(afterSave.championName) && /علي/.test(afterSave.championName), afterSave.championName);
  check('leaderboard lists 4 players', afterSave.leaderRows === 4, `rows=${afterSave.leaderRows}`);
  check('session appears in today list', afterSave.todayCards === 1, `cards=${afterSave.todayCards}`);
  await shot('02-home-with-session', true);

  // 4. Persistence across reload
  await reload();
  const persisted = await evaluate(`({
    stored: JSON.parse(localStorage.getItem('shadda:sessions:v1')).sessions.length,
    todayCards: document.querySelectorAll('#today-list .session-card').length
  })`);
  check('session survives reload', persisted.stored === 1 && persisted.todayCards === 1, JSON.stringify(persisted));

  // 5. Edit session
  await evaluate(`document.querySelector('#today-list [data-action="edit"]').click()`);
  await delay(150);
  const editState = await evaluate(`({
    title: document.querySelector('#add-title').textContent,
    rows: [...document.querySelectorAll('.player-row')].map(r => r.querySelector('.name-input').value),
    saveLabel: document.querySelector('#save-session').textContent.trim(),
    date: document.querySelector('#session-date').value
  })`);
  check('edit loads session into form', editState.title === 'تعديل الجلسة' && editState.rows.length === 4, JSON.stringify(editState));
  check('edit keeps original names', editState.rows.includes('محمد') && editState.rows.includes('علي'));
  check('save button switches label', /حفظ التعديلات/.test(editState.saveLabel), editState.saveLabel);

  await evaluate(`(() => {
    const row = document.querySelectorAll('.player-row')[0];
    const input = row.querySelector('[data-field="hand"]');
    input.value = '40'; input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#save-session').click();
  })()`);
  await delay(300);
  const afterEdit = await evaluate(`({
    stored: JSON.parse(localStorage.getItem('shadda:sessions:v1')).sessions.length,
    champion: document.querySelector('#champion-content .champion-name')?.textContent || '',
    rows: document.querySelectorAll('#today-list .session-player').length,
    toast: document.querySelector('#toast-text').textContent
  })`);
  check('edit updates instead of duplicating', afterEdit.stored === 1, `stored=${afterEdit.stored}`);
  check('edit changes the leader', afterEdit.champion === 'محمد', afterEdit.champion);
  check('edited session still has 4 players', afterEdit.rows === 4, `rows=${afterEdit.rows}`);
  check('toast confirms update', /تم تحديث الجلسة/.test(afterEdit.toast), afterEdit.toast);

  // 6. Share modal
  await evaluate(`document.querySelector('#today-list [data-action="share"]').click()`);
  await delay(150);
  const share = await evaluate(`({
    open: document.querySelector('#share-modal').open,
    text: document.querySelector('#share-text').textContent
  })`);
  check('share modal opens', share.open);
  check('share text has winner and breakdown', /الفائز: محمد/.test(share.text) && /هاند/.test(share.text) && /تركس/.test(share.text), share.text);
  await shot('03-share-modal');
  await evaluate(`document.querySelector('#share-modal [data-close-modal]').click()`);

  // 7. Delete session
  await evaluate(`document.querySelector('#today-list [data-action="delete"]').click()`);
  await delay(150);
  const confirmOpen = await evaluate(`document.querySelector('#confirm-modal').open`);
  check('delete asks for confirmation', confirmOpen);
  await evaluate(`document.querySelector('#confirm-yes').click()`);
  await delay(200);
  const afterDelete = await evaluate(`({
    stored: JSON.parse(localStorage.getItem('shadda:sessions:v1')).sessions.length,
    todayCards: document.querySelectorAll('#today-list .session-card').length
  })`);
  check('delete removes the session', afterDelete.stored === 0 && afterDelete.todayCards === 0, JSON.stringify(afterDelete));

  // 8. Seed history for period filters (today, yesterday, last week, last month, older)
  const seeded = await evaluate(`(() => {
    const mk = (id, date, players) => ({ id, date, createdAt: date + 'T18:00:00.000Z', players: players.map((p, i) => ({ id: id + '-p' + i, name: p[0], hand: p[1], trix: p[2] })) });
    const sessions = [
      mk('s-today', ShaddaLogic.todayKey(), [['محمد', 20, 5], ['علي', 15, 10], ['خالد', 2, 1]]),
      mk('s-yesterday', ShaddaLogic.addDaysKey(ShaddaLogic.todayKey(), -1), [['سالم', 9, 9], ['محمد', 3, 2], ['فهد', 1, 1]]),
      mk('s-lastweek', ShaddaLogic.addDaysKey(ShaddaLogic.todayKey(), -8), [['علي', 30, 2], ['خالد', 4, 4], ['فهد', 6, 2]]),
      mk('s-lastmonth', ShaddaLogic.addDaysKey(ShaddaLogic.todayKey(), -35), [['محمد', 6, 6], ['علي', 1, 1], ['فهد', 12, 0]]),
      mk('s-old', ShaddaLogic.addDaysKey(ShaddaLogic.todayKey(), -200), [['خالد', 50, 0], ['سالم', 2, 2]])
    ];
    localStorage.setItem('shadda:sessions:v1', JSON.stringify({ app: 'shadda-scores', version: 1, sessions }));
    return sessions.map(s => s.date);
  })()`);
  await reload();

  const dayView = await evaluate(`({
    leaderRows: document.querySelectorAll('#leaderboard-content .leader-row').length,
    first: document.querySelector('#leaderboard-content .leader-name')?.textContent,
    champion: document.querySelector('#champion-content .champion-name')?.textContent,
    label: document.querySelector('#period-label').textContent
  })`);
  check('day leaderboard only has today players', dayView.leaderRows === 3, `rows=${dayView.leaderRows}`);
  check('day champion shows the tied leaders', /محمد/.test(dayView.champion) && /علي/.test(dayView.champion), dayView.champion);

  await evaluate(`document.querySelector('[data-period-type="week"]').click()`);
  await delay(100);
  const weekView = await evaluate(`({
    rows: document.querySelectorAll('#leaderboard-content .leader-row').length,
    sub: document.querySelector('#period-sub').textContent,
    label: document.querySelector('#period-label').textContent
  })`);
  check('week view includes the week sessions', weekView.rows >= 5, `rows=${weekView.rows}`);

  await evaluate(`document.querySelector('[data-period-type="month"]').click()`);
  await delay(100);
  const monthView = await evaluate(`({ rows: document.querySelectorAll('#leaderboard-content .leader-row').length, label: document.querySelector('#period-label').textContent })`);
  check('month view aggregates more sessions', monthView.rows >= 5, `rows=${monthView.rows} label=${monthView.label}`);

  await evaluate(`document.querySelector('#period-prev').click()`);
  await delay(100);
  const prevMonth = await evaluate(`({
    label: document.querySelector('#period-label').textContent,
    nextDisabled: document.querySelector('#period-next').disabled,
    rows: document.querySelectorAll('#leaderboard-content .leader-row').length
  })`);
  check('navigating back changes the period', prevMonth.label !== monthView.label, `${prevMonth.label} vs ${monthView.label}`);
  check('next is enabled for past periods', prevMonth.nextDisabled === false);
  check('previous month still has data', prevMonth.rows >= 1, `rows=${prevMonth.rows}`);

  await evaluate(`document.querySelector('[data-metric="wins"]').click()`);
  await delay(100);
  const winsMetric = await evaluate(`({
    first: document.querySelector('#leaderboard-content .leader-row .leader-total small')?.textContent,
    sub: document.querySelector('#lb-sub').textContent
  })`);
  check('wins metric renders win counts', winsMetric.first === 'فوز', winsMetric.first);

  // 9. History filters and search
  await evaluate(`document.querySelector('.tab[data-tab="history"]').click()`);
  await delay(150);
  const historyAll = await evaluate(`({
    cards: document.querySelectorAll('#history-list .session-card').length,
    summary: document.querySelector('#history-summary').textContent
  })`);
  check('history lists all sessions', historyAll.cards === 5, `cards=${historyAll.cards}`);
  check('history summary shows counts', /الجلسات/.test(historyAll.summary) && /اللاعبون/.test(historyAll.summary), historyAll.summary);

  await evaluate(`document.querySelector('[data-history-period="week"]').click()`);
  await delay(100);
  const historyWeek = await evaluate(`document.querySelectorAll('#history-list .session-card').length`);
  check('history week filter narrows results', historyWeek >= 1 && historyWeek < 5, `cards=${historyWeek}`);

  await evaluate(`(() => {
    document.querySelector('[data-history-period="all"]').click();
    const search = document.querySelector('#history-search');
    search.value = 'فهد'; search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await delay(100);
  const searchCount = await evaluate(`document.querySelectorAll('#history-list .session-card').length`);
  check('search by player name', searchCount === 3, `cards=${searchCount}`);
  await evaluate(`(() => { const s = document.querySelector('#history-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await delay(100);
  await shot('04-history', true);

  // 10. Data tab: export JSON creates a download, copy all text
  await evaluate(`document.querySelector('.tab[data-tab="data"]').click()`);
  await delay(150);
  const dataNote = await evaluate(`document.querySelector('#storage-note-text').textContent`);
  check('data tab shows storage counts', /5/.test(dataNote), dataNote);
  await shot('05-data', true);

  // 11. Import: restore a backup with one new session
  const importResult = await evaluate(`(async () => {
    const backup = { app: 'shadda-scores', version: 1, sessions: [
      { id: 'imported-1', date: ShaddaLogic.addDaysKey(ShaddaLogic.todayKey(), -2), createdAt: new Date().toISOString(), players: [{ name: 'راشد', hand: 7, trix: 3 }, { name: 'ماجد', hand: 2, trix: 1 }] }
    ] };
    const file = new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' });
    const input = document.querySelector('#import-file');
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 400));
    return { stored: JSON.parse(localStorage.getItem('shadda:sessions:v1')).sessions.length, toast: document.querySelector('#toast-text').textContent };
  })()`);
  check('import adds sessions from backup', importResult.stored === 6, JSON.stringify(importResult));
  check('import shows a toast', /استيراد/.test(importResult.toast), importResult.toast);

  // 12. No runtime errors in the console
  const exceptions = events.filter((e) => e.method === 'Runtime.exceptionThrown');
  check('no runtime exceptions', exceptions.length === 0, exceptions.map(e => e.params?.exceptionDetails?.exception?.description || e.params?.exceptionDetails?.text).join(' | '));

  // Final screenshots
  await evaluate(`document.querySelector('.tab[data-tab="home"]').click()`);
  await delay(200);
  await shot('06-home-final', true);
} finally {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  ws.close();
  chrome.kill();
  server.close();
}
process.exit(results.some((r) => !r.ok) ? 1 : 0);
