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
  await waitFor('document.readyState === "complete" && !!document.querySelector("#auth-screen")');
  await delay(250);
  await installHelpers();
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
await waitFor('document.readyState === "complete" && !!document.querySelector("#auth-form")');
await delay(400);

/* ------------------------------- page helpers ------------------------------ */

const HELPER_SCRIPT = `window.__t = {
  $(sel) { return document.querySelector(sel); },
  set(sel, value) {
    const el = document.querySelector(sel);
    if (!el) throw new Error('missing ' + sel);
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el;
  },
  click(sel) {
    const el = document.querySelector(sel);
    if (!el) throw new Error('missing ' + sel);
    el.click();
    return el;
  },
  text(sel) { const el = document.querySelector(sel); return el ? el.textContent : ''; },
  count(sel) { return document.querySelectorAll(sel).length; },
  names(sel) { return [...document.querySelectorAll(sel)].map((el) => el.textContent.trim()); },
  fillRow(index, name, score) {
    const row = document.querySelectorAll('#player-rows .player-row')[index];
    if (!row) throw new Error('missing row ' + index);
    const nameInput = row.querySelector('[data-field="name"]');
    const scoreInput = row.querySelector('[data-field="score"]');
    nameInput.value = name; nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    scoreInput.value = score; scoreInput.dispatchEvent(new Event('input', { bubbles: true }));
  },
  storedSessions() { return JSON.parse(localStorage.getItem('shadda:sessions:v1') || '{"sessions":[]}').sessions; },
  storedUsers() { return JSON.parse(localStorage.getItem('shadda:users:v1') || '[]'); }
}; true`;

async function installHelpers() {
  await evaluate(HELPER_SCRIPT);
}

await installHelpers();

async function login(username, password) {
  await evaluate(`__t.set('#auth-username', ${JSON.stringify(username)});
    __t.set('#auth-password', ${JSON.stringify(password)});
    __t.click('#auth-submit'); true`);
  await delay(600);
}

async function logout() {
  await evaluate(`__t.click('#logout-btn'); true`);
  await delay(300);
}

/* -------------------------------- scenario -------------------------------- */

try {
  // 1. First run: admin setup screen
  const setup = await evaluate(`({
    appHidden: document.querySelector('#app-root').hidden,
    authVisible: !document.querySelector('#auth-screen').hidden,
    title: __t.text('#auth-title'),
    confirmVisible: !document.querySelector('#auth-confirm-field').hidden
  })`);
  check('first run shows the admin setup screen', setup.authVisible && setup.appHidden, JSON.stringify(setup));
  check('setup asks for password confirmation', setup.confirmVisible);
  check('setup title mentions the admin', /المدير/.test(setup.title), setup.title);
  await shot('01-auth-setup');

  // 2. Setup validation
  await evaluate(`__t.set('#auth-username', 'emad');
    __t.set('#auth-password', '123');
    __t.set('#auth-confirm', '123');
    __t.click('#auth-submit'); true`);
  await delay(150);
  const setupError = await evaluate(`__t.text('#auth-errors')`);
  check('short password is rejected', /قصيرة/.test(setupError), setupError);

  // 3. Create the admin account
  await evaluate(`__t.set('#auth-confirm', 'secret123');
    __t.set('#auth-password', 'secret123');
    __t.click('#auth-submit'); true`);
  await delay(700);
  const afterSetup = await evaluate(`({
    appVisible: !document.querySelector('#app-root').hidden,
    authHidden: document.querySelector('#auth-screen').hidden,
    users: __t.storedUsers().length,
    role: __t.storedUsers()[0] && __t.storedUsers()[0].role,
    hasPlainPassword: JSON.stringify(__t.storedUsers()).includes('secret123'),
    addTab: !document.querySelector('.tab[data-tab="add"]').hidden,
    usersAdmin: !document.querySelector('#users-admin').hidden,
    userRows: __t.count('#users-list .user-row')
  })`);
  check('admin account created and app opens', afterSetup.appVisible && afterSetup.authHidden && afterSetup.users === 1, JSON.stringify(afterSetup));
  check('first user is an admin', afterSetup.role === 'admin');
  check('password is not stored in plain text', !afterSetup.hasPlainPassword);
  check('admin sees add tab and user management', afterSetup.addTab && afterSetup.usersAdmin && afterSetup.userRows === 1);

  // 4. Game must be chosen before recording
  await evaluate(`__t.click('.tab[data-tab="add"]'); true`);
  await delay(150);
  const beforeGame = await evaluate(`({
    playersHidden: document.querySelector('#players-field').hidden,
    hint: __t.text('#pick-hint')
  })`);
  check('players section is hidden until a game is chosen', beforeGame.playersHidden, JSON.stringify(beforeGame));
  await evaluate(`__t.click('#save-session'); true`);
  await delay(150);
  const noGameError = await evaluate(`({ text: __t.text('#form-errors'), invalid: document.querySelector('#game-picker').classList.contains('is-invalid') })`);
  check('saving without a game shows an error', /اختر اللعبة/.test(noGameError.text), noGameError.text);
  check('game picker is marked invalid', noGameError.invalid);

  // 5. Add a hand session
  await evaluate(`__t.click('#game-picker [data-game="hand"]'); true`);
  await delay(100);
  const handSelected = await evaluate(`({
    playersVisible: !document.querySelector('#players-field').hidden,
    sub: __t.text('#add-sub'),
    scoreLabel: __t.text('#player-rows .field-score label')
  })`);
  check('choosing هاند reveals the players section', handSelected.playersVisible);
  check('form labels the score field as هاند', handSelected.scoreLabel === 'هاند', handSelected.scoreLabel);

  await evaluate(`__t.fillRow(0, 'محمد', '20');
    __t.fillRow(1, 'علي', '15');
    __t.fillRow(2, 'خالد', '10');
    __t.fillRow(3, 'سالم', '8');
    __t.click('#save-session'); true`);
  await delay(400);
  const afterHand = await evaluate(`(() => {
    const stored = __t.storedSessions();
    return {
      count: stored.length,
      game: stored[0] && stored[0].game,
      firstPlayer: stored[0] && stored[0].players[0],
      version: JSON.parse(localStorage.getItem('shadda:sessions:v1')).version,
      champion: __t.text('#champion-content .champion-name'),
      badge: __t.text('#today-list .session-card .game-badge'),
      leaderRows: __t.count('#leaderboard-content .leader-row'),
      toast: __t.text('#toast-text')
    };
  })()`);
  check('hand session saved', afterHand.count === 1 && afterHand.game === 'hand', JSON.stringify(afterHand));
  check('backup format is version 2', afterHand.version === 2);
  check('saved player has a single score', afterHand.firstPlayer && afterHand.firstPlayer.score === 20 && afterHand.firstPlayer.hand === undefined);
  check('champion is the hand winner', afterHand.champion === 'محمد', afterHand.champion);
  check('today card shows the هاند badge', afterHand.badge === 'هاند', afterHand.badge);
  check('toast confirms save', /تم حفظ الجلسة/.test(afterHand.toast), afterHand.toast);

  // 6. Add a trix session
  await evaluate(`__t.click('.tab[data-tab="add"]');
    __t.click('#game-picker [data-game="trix"]'); true`);
  await delay(100);
  const trixSelected = await evaluate(`({ scoreLabel: __t.text('#player-rows .field-score label'), players: __t.count('#player-rows .player-row') })`);
  check('trix session starts with fresh rows', trixSelected.players === 4, `rows=${trixSelected.players}`);
  check('form labels the score field as تركس', trixSelected.scoreLabel === 'تركس', trixSelected.scoreLabel);
  await evaluate(`__t.fillRow(0, 'محمد', '5');
    __t.fillRow(1, 'علي', '10');
    __t.fillRow(2, 'خالد', '3');
    __t.fillRow(3, 'سالم', '5');
    __t.click('#save-session'); true`);
  await delay(400);
  const afterTrix = await evaluate(`(() => {
    const stored = __t.storedSessions();
    const totals = {};
    document.querySelectorAll('#leaderboard-content .leader-row').forEach((row) => {
      totals[row.querySelector('.leader-name').textContent] = row.querySelector('.leader-total strong').textContent;
    });
    const badges = [...document.querySelectorAll('#today-list .game-badge')].map((b) => b.textContent);
    return {
      count: stored.length,
      games: stored.map((s) => s.game).sort(),
      totals,
      badges,
      champion: __t.text('#champion-content .champion-name')
    };
  })()`);
  check('two separate game sessions stored', afterTrix.count === 2 && afterTrix.games.join(',') === 'hand,trix', JSON.stringify(afterTrix.games));
  check('leaderboard combines hand + trix totals', afterTrix.totals['محمد'] === '25' && afterTrix.totals['علي'] === '25' && afterTrix.totals['خالد'] === '13', JSON.stringify(afterTrix.totals));
  check('today list shows both game badges', afterTrix.badges.sort().join(',') === 'تركس,هاند', afterTrix.badges.join(','));
  check('champion shows the tie', /محمد/.test(afterTrix.champion) && /علي/.test(afterTrix.champion), afterTrix.champion);
  await shot('02-home-two-games', true);

  // 7. Reload keeps the admin logged in
  await reload();
  const persisted = await evaluate(`({
    loggedIn: document.querySelector('#auth-screen').hidden,
    cards: __t.count('#today-list .session-card'),
    chip: __t.text('#user-chip-name')
  })`);
  check('session survives reload (still logged in)', persisted.loggedIn && persisted.cards === 2, JSON.stringify(persisted));
  check('header shows the current user', persisted.chip === 'emad', persisted.chip);

  // 8. Edit a session
  await evaluate(`__t.click('#today-list [data-action="edit"]'); true`);
  await delay(200);
  const editState = await evaluate(`({
    title: __t.text('#add-title'),
    trixSelected: document.querySelector('#game-picker [data-game="trix"]').getAttribute('aria-checked'),
    names: __t.names('#player-rows .name-input').map((v) => v),
    saveLabel: __t.text('#save-session')
  })`);
  check('edit loads the session into the form', /تعديل/.test(editState.title) && /حفظ التعديلات/.test(editState.saveLabel), JSON.stringify(editState));
  check('edit restores the game', editState.trixSelected === 'true');

  await evaluate(`(() => {
    const row = document.querySelectorAll('#player-rows .player-row')[0];
    const score = row.querySelector('[data-field="score"]');
    score.value = '30'; score.dispatchEvent(new Event('input', { bubbles: true }));
    __t.click('#save-session');
  })()`);
  await delay(400);
  const afterEdit = await evaluate(`({
    count: __t.storedSessions().length,
    champion: __t.text('#champion-content .champion-name'),
    toast: __t.text('#toast-text')
  })`);
  check('edit updates instead of duplicating', afterEdit.count === 2, `count=${afterEdit.count}`);
  check('edit changes the champion', afterEdit.champion === 'محمد', afterEdit.champion);
  check('toast confirms update', /تم تحديث الجلسة/.test(afterEdit.toast), afterEdit.toast);

  // 9. Share modal
  await evaluate(`__t.click('#today-list [data-action="share"]'); true`);
  await delay(200);
  const share = await evaluate(`({ open: document.querySelector('#share-modal').open, text: __t.text('#share-text') })`);
  check('share modal opens', share.open);
  check('share text includes game and winner', /جلسة (هاند|تركس)/.test(share.text) && /الفائز:/.test(share.text), share.text);
  await shot('03-share-modal');
  await evaluate(`__t.click('#share-modal [data-close-modal]'); true`);

  // 10. Delete a session
  await evaluate(`__t.click('#today-list [data-action="delete"]'); true`);
  await delay(200);
  check('delete asks for confirmation', await evaluate(`document.querySelector('#confirm-modal').open`));
  await evaluate(`__t.click('#confirm-yes'); true`);
  await delay(300);
  check('delete removes the session', await evaluate(`__t.storedSessions().length`) === 1);

  // 11. User management
  await evaluate(`__t.click('.tab[data-tab="data"]'); true`);
  await delay(200);
  const addUser = async (username, password, role) => {
    await evaluate(`document.querySelector('#add-user-panel').open = true;
      __t.set('#new-username', ${JSON.stringify(username)});
      __t.set('#new-user-password', ${JSON.stringify(password)});
      __t.set('#new-user-role', ${JSON.stringify(role)});
      __t.click('#user-form button[type="submit"]'); true`);
    await delay(500);
  };
  await addUser('mona', 'pass1234', 'editor');
  await addUser('sara', 'pass1234', 'viewer');
  const users = await evaluate(`({
    count: __t.storedUsers().length,
    roles: __t.storedUsers().map((u) => u.role).sort().join(','),
    rows: __t.count('#users-list .user-row'),
    plain: JSON.stringify(__t.storedUsers()).includes('pass1234')
  })`);
  check('two extra users stored', users.count === 3 && users.roles === 'admin,editor,viewer', JSON.stringify(users));
  check('user list renders every account', users.rows === 3, `rows=${users.rows}`);
  check('user passwords are hashed', !users.plain);
  await shot('04-users', true);

  // 12. Logout and wrong password
  await logout();
  const loginScreen = await evaluate(`({ title: __t.text('#auth-title'), confirmHidden: document.querySelector('#auth-confirm-field').hidden })`);
  check('logout shows the login screen', loginScreen.title === 'تسجيل الدخول' && loginScreen.confirmHidden, JSON.stringify(loginScreen));
  await login('mona', 'wrongpass');
  const wrongError = await evaluate(`__t.text('#auth-errors')`);
  check('wrong password is rejected', /غير صحيحة/.test(wrongError), wrongError);

  // 13. Editor permissions
  await login('mona', 'pass1234');
  const editor = await evaluate(`({
    loggedIn: document.querySelector('#auth-screen').hidden,
    addTab: !document.querySelector('.tab[data-tab="add"]').hidden,
    usersAdmin: !document.querySelector('#users-admin').hidden,
    exportTool: !document.querySelector('#export-json').closest('.data-tool').hidden,
    clearTool: !document.querySelector('#clear-all').closest('.data-tool').hidden,
    editBtn: !!document.querySelector('#today-list [data-action="edit"]')
  })`);
  check('editor can log in', editor.loggedIn);
  check('editor can add and edit sessions', editor.addTab && editor.editBtn, JSON.stringify(editor));
  check('editor cannot manage users', !editor.usersAdmin);
  check('editor can export but not clear data', editor.exportTool && !editor.clearTool, JSON.stringify(editor));

  // 14. Viewer permissions
  await logout();
  await login('sara', 'pass1234');
  const viewer = await evaluate(`({
    addTabHidden: document.querySelector('.tab[data-tab="add"]').hidden,
    dataToolsHidden: document.querySelector('#data-tools-card').hidden,
    usersAdmin: !document.querySelector('#users-admin').hidden,
    editBtn: !!document.querySelector('#today-list [data-action="edit"]'),
    deleteBtn: !!document.querySelector('#today-list [data-action="delete"]'),
    shareBtn: !!document.querySelector('#today-list [data-action="share"]'),
    quickAdd: document.querySelector('#quick-add').hidden
  })`);
  check('viewer cannot open the add tab', viewer.addTabHidden && viewer.quickAdd);
  check('viewer sees no edit or delete actions', !viewer.editBtn && !viewer.deleteBtn, JSON.stringify(viewer));
  check('viewer can still share results', viewer.shareBtn);
  check('viewer cannot access data tools or user management', viewer.dataToolsHidden && !viewer.usersAdmin);
  await shot('05-viewer-home', true);

  // 15. Back to admin
  await logout();
  await login('emad', 'secret123');
  check('admin can log back in', await evaluate(`document.querySelector('#auth-screen').hidden`));

  // 16. Legacy (v1) data migration
  await evaluate(`(() => {
    const legacy = { app: 'shadda-scores', version: 1, sessions: [{
      id: 'legacy-1', date: ShaddaLogic.todayKey(), createdAt: new Date().toISOString(),
      players: [{ id: 'p1', name: 'محمد', hand: 10, trix: 5 }, { id: 'p2', name: 'علي', hand: 4, trix: 8 }]
    }] };
    localStorage.setItem('shadda:sessions:v1', JSON.stringify(legacy));
  })()`);
  await reload();
  const migrated = await evaluate(`(() => {
    const totals = {};
    document.querySelectorAll('#leaderboard-content .leader-row').forEach((row) => {
      totals[row.querySelector('.leader-name').textContent] = row.querySelector('.leader-total strong').textContent;
    });
    return {
      totals,
      cards: __t.count('#today-list .session-card'),
      badges: __t.names('#today-list .game-badge').sort().join(',')
    };
  })()`);
  check('legacy session splits into hand + trix', migrated.cards === 2 && migrated.badges === 'تركس,هاند', JSON.stringify(migrated));
  check('legacy totals are preserved', migrated.totals['محمد'] === '15' && migrated.totals['علي'] === '12', JSON.stringify(migrated.totals));
  await shot('06-migrated-history', true);

  // 17. No runtime errors
  const exceptions = events.filter((e) => e.method === 'Runtime.exceptionThrown');
  check('no runtime exceptions', exceptions.length === 0,
    exceptions.map((e) => e.params?.exceptionDetails?.exception?.description || e.params?.exceptionDetails?.text).join(' | '));
} finally {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  ws.close();
  chrome.kill();
  server.close();
}
process.exit(results.some((r) => !r.ok) ? 1 : 0);
