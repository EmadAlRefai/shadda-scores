/*
 * Shadda Scores — UI controller.
 * All data stays on this device (localStorage). Logic lives in js/logic.js.
 *
 * Local accounts: users are stored on this browser only. Passwords are kept
 * as salted, iterated SHA-256 hashes (see logic.js) — a local deterrent, not
 * server-grade authentication.
 */
(function () {
  'use strict';

  var L = window.ShaddaLogic;
  if (!L) return;

  var STORAGE_KEY = 'shadda:sessions:v1';
  var DRAFT_KEY = 'shadda:draft:v2';
  var USERS_KEY = 'shadda:users:v1';
  var AUTH_KEY = 'shadda:auth:v1';
  var MAX_ROWS = 12;
  var MAX_NAME = 40;
  var LEADER_LIMIT = 25;
  var TABS = ['home', 'add', 'history', 'data'];

  /* -------------------------------- Helpers -------------------------------- */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function h(tag, attrs) {
    var node = document.createElement(tag);
    var children = Array.prototype.slice.call(arguments, 2);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === null || value === undefined || value === false) return;
        if (key === 'class') node.className = value;
        else if (key === 'dataset') Object.assign(node.dataset, value);
        else if (key === 'text') node.textContent = value;
        else if (key.indexOf('on') === 0 && typeof value === 'function') {
          node.addEventListener(key.slice(2), value);
        } else node.setAttribute(key, value === true ? '' : String(value));
      });
    }
    children.forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      if (Array.isArray(child)) {
        child.forEach(function (inner) {
          if (inner !== null && inner !== undefined && inner !== false) {
            node.append(inner instanceof Node ? inner : String(inner));
          }
        });
      } else {
        node.append(child instanceof Node ? child : document.createTextNode(String(child)));
      }
    });
    return node;
  }

  function icon(name) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS(NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  function todayKey() {
    return L.todayKey();
  }

  function timeOf(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function plural(count, one, few, many) {
    if (count === 1) return one;
    if (count >= 2 && count <= 10) return few;
    return many;
  }

  function can(permission) {
    return auth.currentUser ? L.can(auth.currentUser.role, permission) : false;
  }

  /* -------------------------------- Storage -------------------------------- */

  var hasStorage = (function () {
    try {
      var k = '__shadda_test__';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      return true;
    } catch (err) {
      return false;
    }
  })();

  function loadSessions() {
    if (!hasStorage) return [];
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      return L.sortSessions(L.parseBackup(raw).sessions);
    } catch (err) {
      return [];
    }
  }

  function persistSessions() {
    if (!hasStorage) {
      toast('تعذر الحفظ: التخزين المحلي غير متاح في هذا المتصفح', 'error');
      return false;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(L.buildBackupObject(state.sessions)));
      return true;
    } catch (err) {
      toast('مساحة التخزين ممتلئة — تعذر حفظ البيانات', 'error');
      return false;
    }
  }

  function loadUsers() {
    if (!hasStorage) return [];
    try {
      var raw = window.localStorage.getItem(USERS_KEY);
      if (!raw) return [];
      var list = JSON.parse(raw);
      if (!Array.isArray(list)) return [];
      return list.filter(function (u) {
        return u && typeof u.id === 'string' && typeof u.username === 'string' &&
          L.isValidRole(u.role) && u.password &&
          typeof u.password.hash === 'string' && typeof u.password.salt === 'string';
      });
    } catch (err) {
      return [];
    }
  }

  function persistUsers() {
    if (!hasStorage) {
      toast('تعذر الحفظ: التخزين المحلي غير متاح', 'error');
      return false;
    }
    try {
      window.localStorage.setItem(USERS_KEY, JSON.stringify(auth.users));
      return true;
    } catch (err) {
      toast('تعذر حفظ المستخدمين', 'error');
      return false;
    }
  }

  function loadCurrentUser() {
    if (!hasStorage) return null;
    var id = window.localStorage.getItem(AUTH_KEY);
    if (!id) return null;
    return auth.users.find(function (u) { return u.id === id; }) || null;
  }

  function setCurrentUser(user) {
    auth.currentUser = user || null;
    if (!hasStorage) return;
    if (user) window.localStorage.setItem(AUTH_KEY, user.id);
    else window.localStorage.removeItem(AUTH_KEY);
  }

  function saveDraft() {
    try {
      window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
        rows: state.draftRows,
        date: $('#session-date') ? $('#session-date').value : '',
        editingId: state.editingId,
        game: state.draftGame
      }));
    } catch (err) { /* ignore */ }
  }

  function clearDraft() {
    try { window.sessionStorage.removeItem(DRAFT_KEY); } catch (err) { /* ignore */ }
  }

  function loadDraft() {
    try {
      var raw = window.sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || !Array.isArray(data.rows)) return null;
      var rows = data.rows.filter(function (r) { return r && typeof r.key === 'string'; }).map(function (r) {
        return {
          key: r.key,
          name: r.name == null ? '' : String(r.name),
          score: r.score == null ? '' : String(r.score)
        };
      });
      if (!rows.length) return null;
      return {
        rows: rows,
        date: data.date,
        editingId: data.editingId,
        game: L.isValidGame(data.game) ? data.game : null
      };
    } catch (err) {
      return null;
    }
  }

  /* --------------------------------- State --------------------------------- */

  var rowSeq = 0;
  function newRow(name, score) {
    rowSeq += 1;
    return { key: 'r' + rowSeq, name: name || '', score: score == null ? '' : String(score) };
  }

  function emptyRows(count) {
    var rows = [];
    for (var i = 0; i < count; i++) rows.push(newRow());
    return rows;
  }

  var auth = { users: [], currentUser: null };
  var state = {
    sessions: [],
    tab: 'home',
    periodType: 'day',
    periodAnchor: todayKey(),
    metric: 'total',
    dayChipsDate: todayKey(),
    historyPeriod: 'all',
    historyAnchor: todayKey(),
    historyQuery: '',
    editingId: null,
    draftRows: [],
    draftGame: null,
    confirmAction: null,
    shareSessionId: null
  };
  var appStarted = false;
  var deferredPrompt = null;

  /* --------------------------------- Toast --------------------------------- */

  var toastTimer = null;
  function toast(message, type) {
    var box = $('#toast');
    $('#toast-text').textContent = message;
    box.classList.remove('success', 'error');
    if (type) box.classList.add(type);
    var use = box.querySelector('use');
    if (use) use.setAttribute('href', type === 'error' ? '#i-warning' : '#i-check');
    box.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { box.classList.remove('show'); }, 3200);
  }

  /* -------------------------------- Modals --------------------------------- */

  function showModal(dialog) {
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function closeModal(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  function openConfirm(opts) {
    $('#confirm-title').textContent = opts.title || 'تأكيد';
    $('#confirm-text').textContent = opts.text || '';
    $('#confirm-yes').textContent = opts.confirmLabel || 'تأكيد';
    state.confirmAction = opts.onConfirm || null;
    showModal($('#confirm-modal'));
  }

  function openShare(sessionId) {
    var session = state.sessions.find(function (s) { return s.id === sessionId; });
    if (!session) return;
    state.shareSessionId = sessionId;
    $('#share-text').textContent = L.buildShareText(session);
    showModal($('#share-modal'));
    $('#copy-share').focus();
  }

  /* ------------------------------- Clipboard -------------------------------- */

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    var area = h('textarea', { readonly: true, style: 'position:fixed;top:-200px;opacity:0' });
    area.value = text;
    document.body.appendChild(area);
    area.focus();
    area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    area.remove();
    return ok;
  }

  /* ------------------------------ Auth screen ------------------------------- */

  var authMode = 'login';

  function renderAuthErrors(errors) {
    var box = $('#auth-errors');
    box.replaceChildren();
    if (!errors || !errors.length) return;
    var ul = h('ul');
    errors.forEach(function (message) { ul.append(h('li', {}, message)); });
    box.append(ul);
  }

  function showAuth(mode) {
    authMode = mode === 'setup' ? 'setup' : 'login';
    var setup = authMode === 'setup';
    $('#auth-screen').hidden = false;
    $('#app-root').hidden = true;
    $('#auth-title').textContent = setup ? 'إنشاء حساب المدير' : 'تسجيل الدخول';
    $('#auth-sub').textContent = setup
      ? 'أول حساب في التطبيق يكون «مدير»، ويمكنه لاحقًا إضافة مستخدمين بصلاحيات مختلفة.'
      : 'أدخل اسم المستخدم وكلمة المرور للمتابعة.';
    $('#auth-confirm-field').hidden = !setup;
    $('#auth-submit').textContent = setup ? 'إنشاء الحساب' : 'تسجيل الدخول';
    $('#auth-password').setAttribute('autocomplete', setup ? 'new-password' : 'current-password');
    $('#auth-form').reset();
    renderAuthErrors([]);
    window.setTimeout(function () { $('#auth-username').focus(); }, 60);
  }

  function submitAuth(event) {
    event.preventDefault();
    if (!hasStorage) {
      renderAuthErrors(['التخزين المحلي غير متاح في هذا المتصفح — لا يمكن إنشاء حساب.']);
      return;
    }
    var username = $('#auth-username').value;
    var password = $('#auth-password').value;
    var errors = [];

    if (authMode === 'setup') {
      var confirm = $('#auth-confirm').value;
      var nameError = L.validateUsername(username, []);
      var passwordError = L.validatePassword(password, confirm);
      if (nameError) errors.push(nameError);
      if (passwordError) errors.push(passwordError);
      if (errors.length) {
        renderAuthErrors(errors);
        return;
      }
      var admin = {
        id: L.makeId('u'),
        username: L.cleanName(username),
        role: 'admin',
        password: L.makePasswordRecord(password),
        createdAt: new Date().toISOString()
      };
      auth.users.push(admin);
      persistUsers();
      setCurrentUser(admin);
      renderAuthErrors([]);
      enterApp();
      toast('مرحبًا ' + admin.username + '! تم إنشاء حساب المدير');
      return;
    }

    if (!L.cleanName(username) || !password) {
      renderAuthErrors(['أدخل اسم المستخدم وكلمة المرور.']);
      return;
    }
    var found = auth.users.find(function (u) {
      return L.normalizeUsername(u.username) === L.normalizeUsername(username);
    });
    if (!found || !L.verifyPasswordRecord(password, found.password)) {
      renderAuthErrors(['اسم المستخدم أو كلمة المرور غير صحيحة.']);
      return;
    }
    setCurrentUser(found);
    renderAuthErrors([]);
    enterApp();
    toast('مرحبًا ' + found.username);
  }

  function logout() {
    setCurrentUser(null);
    showAuth('login');
    toast('تم تسجيل الخروج');
  }

  /* -------------------------------- App boot -------------------------------- */

  function enterApp() {
    $('#auth-screen').hidden = true;
    $('#app-root').hidden = false;

    if (!appStarted) {
      appStarted = true;
      bindAppEvents();
      renderRows();
      updateDateHint();
      updateLiveSummary();
    }
    renderGamePicker();
    applyUserChrome();
    applyPermissions();
    renderAll();
    setActiveTab('home', { skipScroll: true });
  }

  function applyUserChrome() {
    var user = auth.currentUser;
    $('#user-chip-name').textContent = user ? user.username : '';
    $('#user-chip-role').textContent = user ? L.roleLabel(user.role) : '';
    $('#user-avatar').textContent = user ? user.username.charAt(0).toUpperCase() : '؟';
    if (deferredPrompt) $('#install-btn').hidden = false;
  }

  function applyPermissions() {
    var canEdit = can('edit-sessions');
    var canExport = can('export');
    var canData = can('manage-data');
    var canUsers = can('manage-users');

    $$('.tab').forEach(function (btn) {
      if (btn.dataset.tab === 'add') btn.hidden = !canEdit;
    });
    $('#quick-add').hidden = !canEdit;
    $('#users-admin').hidden = !canUsers;
    $('#export-json').closest('.data-tool').hidden = !canExport;
    $('#export-csv').closest('.data-tool').hidden = !canExport;
    $('#copy-all').closest('.data-tool').hidden = !canExport;
    $('#import-file').closest('.data-tool').hidden = !canData;
    $('#clear-all').closest('.data-tool').hidden = !canData;
    $('#data-tools-card').hidden = !canExport && !canData;

    renderAccount();
    renderUsersList();
  }

  function visibleTabs() {
    return TABS.filter(function (tab) { return tab !== 'add' || can('edit-sessions'); });
  }

  function setActiveTab(name, opts) {
    var options = opts || {};
    if (TABS.indexOf(name) === -1) name = 'home';
    if (name === 'add' && !can('edit-sessions')) name = 'home';
    state.tab = name;
    $$('.tab').forEach(function (btn) {
      btn.setAttribute('aria-selected', btn.dataset.tab === name ? 'true' : 'false');
      btn.tabIndex = btn.dataset.tab === name ? 0 : -1;
    });
    $$('[data-panel]').forEach(function (panel) {
      panel.hidden = panel.dataset.panel !== name;
    });
    if (name === 'home') renderHome();
    if (name === 'history') renderHistory();
    if (name === 'data') renderData();
    if (name === 'add' && options.focusName) {
      var first = $('#player-rows .name-input');
      if (first) first.focus();
    }
    if (!options.skipScroll) {
      try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (err) { window.scrollTo(0, 0); }
    }
  }

  /* ---------------------------------- Home --------------------------------- */

  function sessionsInRange(range) {
    return state.sessions.filter(function (s) { return s.date >= range.start && s.date <= range.end; });
  }

  function renderChampion() {
    var range = L.getPeriodRange(state.periodType, state.periodAnchor, todayKey());
    var inRange = sessionsInRange(range);
    var rows = L.aggregate(inRange, 'total');
    var content = $('#champion-content');

    $('#champion-title').textContent = L.championTitle(state.periodType);
    $('#champion-meta').textContent = range.relative || '';

    content.replaceChildren();
    if (!rows.length) {
      content.append(h('div', { class: 'champion-empty' },
        h('div', { class: 'medal' }, icon('medal')),
        h('div', {},
          h('p', {}, h('strong', {}, 'لا يوجد بطل بعد'), 'أضف جلسة جديدة لهذه الفترة لتظهر النتائج هنا.')
        )
      ));
      return;
    }

    var winners = rows.filter(function (r) { return r.rank === 1; });
    var top = winners[0];
    var names = winners.map(function (w) { return w.name; }).join(' و ');
    var runner = rows.find(function (r) { return r.rank > 1; });

    content.append(h('div', { class: 'champion-name' }, names));
    content.append(h('div', { class: 'champion-score' },
      h('strong', { class: 'num' }, L.formatNumber(top.total)),
      h('span', {}, 'نقطة'),
      winners.length > 1
        ? h('span', {}, winners.length === 2 ? '· تعادل بين لاعبين' : '· تعادل بين ' + winners.length + ' لاعبين')
        : h('span', {}, '· هاند ' + top.hand + ' · تركس ' + top.trix)
    ));
    content.append(h('div', { class: 'champion-runners' },
      h('span', {}, h('b', {}, String(inRange.length)), ' ' + plural(inRange.length, 'جلسة', 'جلسات', 'جلسة')),
      h('span', {}, h('b', {}, String(rows.length)), ' ' + plural(rows.length, 'لاعب', 'لاعبين', 'لاعبًا')),
      runner ? h('span', {}, 'الوصيف: ', h('b', {}, runner.name), ' (' + L.formatNumber(runner.total) + ')') : null
    ));
  }

  function renderLeaderboard() {
    var range = L.getPeriodRange(state.periodType, state.periodAnchor, todayKey());
    var rows = L.aggregate(sessionsInRange(range), state.metric);
    var listBox = $('#leaderboard-content');

    $('#period-label').textContent = range.label;
    $('#period-sub').textContent = range.relative
      ? range.relative
      : (range.isCurrent ? L.periodTypeLabel(range.type) + ' الحالي' : L.periodTypeLabel(range.type));
    $('#period-next').disabled = range.isCurrent;
    $('#lb-sub').textContent = state.metric === 'wins'
      ? 'أكثر اللاعبين فوزًا بجولات هذه الفترة'
      : 'أفضل اللاعبين حسب مجموع النقاط في هذه الفترة';

    $$('[data-period-type]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', btn.dataset.periodType === state.periodType ? 'true' : 'false');
    });
    $$('[data-metric]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', btn.dataset.metric === state.metric ? 'true' : 'false');
    });

    if (!rows.length) {
      listBox.replaceChildren(h('div', { class: 'empty' },
        h('div', { class: 'empty-icon' }, icon('cards')),
        h('strong', {}, 'لا توجد نتائج في هذه الفترة'),
        h('p', {}, 'جرّب فترة أخرى، أو أضف جلسة جديدة.')
      ));
      return;
    }

    var shown = rows.slice(0, LEADER_LIMIT);
    var ol = h('ol', { class: 'leader-list' });
    shown.forEach(function (row) {
      ol.append(h('li', { class: 'leader-row' + (row.rank === 1 ? ' is-first' : '') },
        h('span', { class: 'rank-badge num' }, String(row.rank)),
        h('div', { class: 'leader-main' },
          h('div', { class: 'leader-name', title: row.name }, row.name),
          h('div', { class: 'leader-meta' },
            h('span', {}, row.sessions + ' ' + plural(row.sessions, 'جلسة', 'جلسات', 'جلسة')),
            h('span', {}, 'فوز ' + row.wins),
            h('span', { class: 'breakdown' },
              h('span', { class: 'hand' }, 'هاند ' + row.hand),
              h('span', { class: 'trix' }, 'تركس ' + row.trix)
            )
          )
        ),
        h('div', { class: 'leader-total' },
          h('strong', { class: 'num' }, state.metric === 'wins' ? String(row.wins) : L.formatNumber(row.total)),
          h('small', {}, state.metric === 'wins' ? 'فوز' : 'نقطة')
        )
      ));
    });
    listBox.replaceChildren(ol);
    if (rows.length > shown.length) {
      listBox.append(h('p', { style: 'margin-top:10px;font-size:12.5px;color:var(--muted)' },
        'يُعرض أول ' + shown.length + ' لاعبًا من ' + rows.length + '.'));
    }
  }

  function renderDayChips() {
    var box = $('#day-chips');
    var today = todayKey();
    var dates = state.sessions.map(function (s) { return s.date; });
    dates.push(today);
    if (state.dayChipsDate) dates.push(state.dayChipsDate);
    dates = Array.from(new Set(dates)).sort().reverse().slice(0, 10);
    if (dates.indexOf(today) === -1) dates.unshift(today);

    box.replaceChildren();
    dates.forEach(function (date) {
      var rel = L.relativeDayLabel(date, today);
      var label = rel || L.formatShortDate(date);
      var count = state.sessions.filter(function (s) { return s.date === date; }).length;
      box.append(h('button', {
        type: 'button',
        class: 'session-chip',
        'aria-pressed': date === state.dayChipsDate ? 'true' : 'false',
        dataset: { dayChip: date }
      },
        h('span', {}, label),
        h('span', { class: 'count num' }, String(count))
      ));
    });
  }

  function renderToday() {
    renderDayChips();
    var list = $('#today-list');
    var date = state.dayChipsDate;
    var sessions = L.sortSessions(state.sessions.filter(function (s) { return s.date === date; }));
    var rel = L.relativeDayLabel(date, todayKey());
    $('#today-sub').textContent = L.formatFullDate(date) + (rel && rel !== 'اليوم' ? ' · ' + rel : '');

    list.replaceChildren();
    if (!sessions.length) {
      list.append(h('li', {},
        h('div', { class: 'empty' },
          h('div', { class: 'empty-icon' }, icon('cards')),
          h('strong', {}, 'لا توجد جلسات في هذا اليوم'),
          h('p', {}, 'أضف أسماء اللاعبين ونقاط الهاند أو التركس، وسيظهر الفائز هنا مباشرة.'),
          can('edit-sessions')
            ? h('button', { type: 'button', class: 'btn btn-primary btn-sm', dataset: { action: 'go-add' } }, icon('plus'), 'جلسة جديدة')
            : null
        )
      ));
      return;
    }
    sessions.forEach(function (session) { list.append(renderSessionCard(session)); });
  }

  function renderSessionCard(session) {
    var summary = L.sessionSummary(session);
    var winners = summary.filter(function (p) { return p.rank === 1; });
    var badge = L.formatDayBadge(session.date);
    var winnerNames = winners.map(function (w) { return w.name; }).join('، ');
    var time = timeOf(session.createdAt);
    var game = L.isValidGame(session.game) ? session.game : 'hand';
    var canEdit = can('edit-sessions');

    var players = h('ol', { class: 'session-players' });
    summary.forEach(function (p) {
      players.append(h('li', { class: 'session-player' + (p.rank === 1 ? ' is-winner' : '') },
        h('span', { class: 'pos num' }, String(p.rank)),
        h('span', { class: 'pinfo' }, h('span', { class: 'pname' }, p.name)),
        h('span', { class: 'ptotal num' }, String(p.score))
      ));
    });

    return h('li', { class: 'session-card' },
      h('div', { class: 'session-head' },
        h('div', { class: 'date-badge' }, h('b', {}, badge.day), h('span', {}, badge.month)),
        h('div', { class: 'session-head-info' },
          h('strong', { class: 'session-title' },
            h('span', { class: 'game-badge game-' + game }, L.gameLabel(game)),
            h('span', {}, L.playerCountLabel(summary.length))
          ),
          h('small', {}, (time ? time + ' · ' : '') + (session.updatedAt ? 'معدّلة' : 'جلسة'))
        ),
        h('div', { class: 'session-actions' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'مشاركة نتيجة الجلسة', title: 'مشاركة', dataset: { action: 'share', id: session.id } }, icon('share')),
          canEdit ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'تعديل الجلسة', title: 'تعديل', dataset: { action: 'edit', id: session.id } }, icon('edit')) : null,
          canEdit ? h('button', { type: 'button', class: 'icon-btn danger', 'aria-label': 'حذف الجلسة', title: 'حذف', dataset: { action: 'delete', id: session.id } }, icon('trash')) : null
        )
      ),
      players,
      h('div', { class: 'session-foot' },
        h('span', { class: 'winner-line' }, icon('trophy'), 'الفائز: ', h('b', {}, winnerNames)),
        h('span', { class: 'num' }, String(summary.length ? summary[0].score : 0) + ' نقطة')
      )
    );
  }

  function renderHome() {
    renderChampion();
    renderLeaderboard();
    renderToday();
  }

  /* -------------------------------- History -------------------------------- */

  function renderHistory() {
    $$('[data-history-period]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', btn.dataset.historyPeriod === state.historyPeriod ? 'true' : 'false');
    });

    var filtered = L.filterSessions(state.sessions, {
      period: state.historyPeriod,
      anchor: state.historyAnchor,
      query: state.historyQuery,
      today: todayKey()
    });

    var summaryBox = $('#history-summary');
    summaryBox.replaceChildren();
    if (filtered.length) {
      var rows = L.aggregate(filtered, 'total');
      summaryBox.append(
        h('span', {}, 'الجولات: ', h('b', { class: 'num' }, String(filtered.length))),
        h('span', {}, 'اللاعبون: ', h('b', { class: 'num' }, String(rows.length))),
        rows.length ? h('span', {}, 'الأول: ', h('b', {}, rows[0].name), ' (' + L.formatNumber(rows[0].total) + ')') : null
      );
    } else {
      summaryBox.append(h('span', {}, 'لا توجد جلسات مطابقة.'));
    }

    var list = $('#history-list');
    list.replaceChildren();
    if (!filtered.length) {
      list.append(h('li', {},
        h('div', { class: 'empty' },
          h('div', { class: 'empty-icon' }, icon('list')),
          h('strong', {}, 'السجل فارغ'),
          h('p', {}, state.sessions.length ? 'غيّر الفترة أو البحث لعرض نتائج أخرى.' : 'ستظهر هنا كل الجلسات التي تحفظها.')
        )
      ));
      return;
    }
    filtered.forEach(function (session) { list.append(renderSessionCard(session)); });
  }

  /* ---------------------------------- Data --------------------------------- */

  function renderData() {
    var players = L.getRoster(state.sessions);
    $('#storage-note-text').textContent = 'داخل متصفح هذا الجهاز (localStorage)، ولا تُرسل إلى أي خادم. لديك حاليًا ' +
      state.sessions.length + ' ' + plural(state.sessions.length, 'جلسة', 'جلسات', 'جلسة') + ' و' +
      players.length + ' ' + plural(players.length, 'لاعب', 'لاعبين', 'لاعبًا') +
      '. لا تحذف بيانات المتصفح دون تصدير نسخة احتياطية.';
  }

  function renderAccount() {
    var box = $('#account-current');
    box.replaceChildren();
    var user = auth.currentUser;
    if (!user) return;
    box.append(h('div', { class: 'account-user' },
      h('span', { class: 'avatar avatar-lg', 'aria-hidden': 'true' }, user.username.charAt(0).toUpperCase()),
      h('div', { class: 'account-meta' },
        h('strong', {}, user.username),
        h('span', { class: 'role-badge role-' + user.role }, L.roleLabel(user.role))
      ),
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', id: 'logout-btn' }, icon('logout'), 'تسجيل الخروج')
    ));
  }

  function roleOptions(selected) {
    return L.ROLE_DEFS.map(function (role) {
      return h('option', { value: role.id, selected: role.id === selected }, role.label);
    });
  }

  function renderUsersList() {
    var list = $('#users-list');
    if (!list) return;
    list.replaceChildren();
    if (!can('manage-users')) return;
    auth.users.forEach(function (user) {
      var isSelf = auth.currentUser && user.id === auth.currentUser.id;
      list.append(h('li', { class: 'user-row' },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, user.username.charAt(0).toUpperCase()),
        h('div', { class: 'user-main' },
          h('strong', {}, user.username + (isSelf ? ' (أنت)' : '')),
          h('small', {}, L.roleLabel(user.role) + ' · أُضيف ' + (user.createdAt ? L.formatShortDate(String(user.createdAt).slice(0, 10)) : ''))
        ),
        h('select', {
          class: 'input role-select',
          'aria-label': 'صلاحية ' + user.username,
          dataset: { roleFor: user.id },
          disabled: isSelf ? true : null
        }, roleOptions(user.role)),
        h('button', {
          type: 'button', class: 'icon-btn danger',
          'aria-label': 'حذف المستخدم ' + user.username,
          dataset: { deleteUser: user.id },
          disabled: isSelf || auth.users.length <= 1 ? true : null
        }, icon('trash'))
      ));
    });
  }

  function renderUserFormErrors(errors) {
    var box = $('#user-form-errors');
    box.replaceChildren();
    if (!errors || !errors.length) return;
    var ul = h('ul');
    errors.forEach(function (msg) { ul.append(h('li', {}, msg)); });
    box.append(ul);
  }

  function submitUserForm(event) {
    event.preventDefault();
    if (!can('manage-users')) return;
    var username = $('#new-username').value;
    var password = $('#new-user-password').value;
    var role = $('#new-user-role').value;
    var errors = [];

    var nameError = L.validateUsername(username, auth.users.map(function (u) { return u.username; }));
    if (nameError) errors.push(nameError);
    var passwordError = L.validatePassword(password);
    if (passwordError) errors.push(passwordError);
    if (!L.isValidRole(role)) errors.push('اختر الصلاحية.');

    if (errors.length) {
      renderUserFormErrors(errors);
      return;
    }

    var user = {
      id: L.makeId('u'),
      username: L.cleanName(username),
      role: role,
      password: L.makePasswordRecord(password),
      createdAt: new Date().toISOString()
    };
    auth.users.push(user);
    persistUsers();
    renderUserFormErrors([]);
    $('#user-form').reset();
    $('#add-user-panel').open = false;
    renderUsersList();
    toast('تمت إضافة المستخدم ' + user.username);
  }

  function deleteUser(userId) {
    if (!can('manage-users')) return;
    var user = auth.users.find(function (u) { return u.id === userId; });
    if (!user) return;
    if (auth.currentUser && auth.currentUser.id === userId) return;
    openConfirm({
      title: 'حذف المستخدم',
      text: 'سيتم حذف حساب «' + user.username + '» من هذا الجهاز. النتائج المسجلة لا تُحذف.',
      confirmLabel: 'حذف الحساب',
      onConfirm: function () {
        auth.users = auth.users.filter(function (u) { return u.id !== userId; });
        persistUsers();
        renderUsersList();
        toast('تم حذف الحساب');
      }
    });
  }

  /* -------------------------------- Sessions -------------------------------- */

  function deleteSession(id) {
    if (!can('edit-sessions')) return;
    var session = state.sessions.find(function (s) { return s.id === id; });
    if (!session) return;
    openConfirm({
      title: 'حذف الجلسة',
      text: 'سيتم حذف جلسة ' + L.gameLabel(session.game) + ' بتاريخ ' + L.formatFullDate(session.date) +
        ' (' + L.playerCountLabel(session.players.length) + ') نهائيًا من هذا الجهاز. لا يمكن التراجع.',
      confirmLabel: 'حذف الجلسة',
      onConfirm: function () {
        state.sessions = state.sessions.filter(function (s) { return s.id !== id; });
        persistSessions();
        if (state.editingId === id) resetForm({ silent: true });
        renderAll();
        toast('تم حذف الجلسة');
      }
    });
  }

  function handleListClick(event) {
    var target = event.target.closest('[data-action]');
    if (!target) return;
    var action = target.dataset.action;
    var id = target.dataset.id;
    if (action === 'go-add') {
      if (can('edit-sessions')) setActiveTab('add', { focusName: true });
      return;
    }
    if (!id) return;
    if (action === 'share') openShare(id);
    else if (action === 'edit' && can('edit-sessions')) startEdit(id);
    else if (action === 'delete' && can('edit-sessions')) deleteSession(id);
  }

  /* ---------------------------------- Form --------------------------------- */

  function renderGamePicker() {
    $$('#game-picker [data-game]').forEach(function (btn) {
      btn.setAttribute('aria-checked', btn.dataset.game === state.draftGame ? 'true' : 'false');
    });
    $('#players-field').hidden = !state.draftGame;
    $('#pick-hint').hidden = Boolean(state.draftGame);
    $('#add-sub').textContent = state.draftGame
      ? 'جولة ' + L.gameLabel(state.draftGame) + ': أدخل أسماء اللاعبين ونقاطهم.'
      : 'اختر اللعبة أولًا ثم سجّل نقاط اللاعبين.';
    if (!state.draftGame) $('#game-picker').classList.remove('is-invalid');
  }

  function renderRows(focusKey) {
    var box = $('#player-rows');
    box.replaceChildren();
    var scoreLabel = state.draftGame ? L.gameLabel(state.draftGame) : 'النقاط';
    state.draftRows.forEach(function (row, index) {
      box.append(h('div', { class: 'player-row', dataset: { key: row.key } },
        h('span', { class: 'row-num num' }, String(index + 1)),
        h('div', { class: 'field field-name' },
          h('label', { for: 'name-' + row.key }, 'الاسم'),
          h('input', {
            class: 'input name-input', id: 'name-' + row.key, type: 'text',
            value: row.name, maxlength: MAX_NAME, autocomplete: 'off',
            enterkeyhint: 'next', placeholder: 'اسم اللاعب', dataset: { field: 'name' }
          })
        ),
        h('div', { class: 'field field-score' },
          h('label', { for: 'score-' + row.key }, scoreLabel),
          h('input', {
            class: 'input score-input', id: 'score-' + row.key, type: 'text',
            inputmode: 'numeric', value: row.score, autocomplete: 'off',
            enterkeyhint: 'done', placeholder: '0', dataset: { field: 'score' }
          })
        ),
        h('button', {
          type: 'button', class: 'remove-row', 'aria-label': 'حذف اللاعب ' + (index + 1),
          dataset: { removeRow: row.key },
          disabled: state.draftRows.length <= 2 ? true : null
        }, icon('x'))
      ));
    });

    if (focusKey) {
      var input = box.querySelector('[data-key="' + focusKey + '"] .name-input');
      if (input) input.focus();
    }
  }

  function renderSuggestions() {
    var box = $('#name-suggestions');
    box.replaceChildren();
    var used = new Set(state.draftRows.map(function (r) { return L.normalizeName(r.name); }));
    var roster = L.getRoster(state.sessions).filter(function (p) { return !used.has(p.key); }).slice(0, 8);
    roster.forEach(function (p) {
      box.append(h('button', { type: 'button', class: 'chip', dataset: { suggestion: p.name } }, icon('user-plus'), p.name));
    });
  }

  function updateLiveSummary() {
    var box = $('#live-summary');
    if (!state.draftGame) {
      box.replaceChildren(h('span', {}, 'اختر اللعبة أولًا لعرض الملخص.'));
      return;
    }
    var rows = state.draftRows.filter(function (r) { return L.cleanName(r.name); });
    if (!rows.length) {
      box.replaceChildren(h('span', {}, 'اكتب أسماء اللاعبين ونقاطهم — الترتيب يُحسب تلقائيًا.'));
      return;
    }
    var parsed = rows.map(function (r) {
      var score = L.parseScore(r.score);
      return { name: L.cleanName(r.name), score: score.ok ? score.value : null };
    });
    var valid = parsed.filter(function (p) { return p.score !== null; });
    var leader = valid.slice().sort(function (a, b) { return b.score - a.score; })[0];
    var parts = [h('span', {}, 'اللاعبون: ', h('b', {}, String(rows.length)))];
    if (leader) parts.push(h('span', { class: 'lead' }, 'الأول حتى الآن: ', h('b', {}, leader.name), ' (' + leader.score + ')'));
    box.replaceChildren.apply(box, parts);
  }

  function renderErrors(errors) {
    var box = $('#form-errors');
    box.replaceChildren();
    if (!errors || !errors.length) return;
    var seen = new Set();
    var ul = h('ul');
    errors.forEach(function (err) {
      if (seen.has(err.message)) return;
      seen.add(err.message);
      ul.append(h('li', {}, err.message));
    });
    box.append(h('strong', {}, 'راجع البيانات:'), ul);
  }

  function markInvalid(errors) {
    $$('#player-rows .input').forEach(function (input) { input.removeAttribute('aria-invalid'); });
    $('#session-date').removeAttribute('aria-invalid');
    $('#game-picker').classList.remove('is-invalid');

    (errors || []).forEach(function (err) {
      if (err.field === 'game') {
        $('#game-picker').classList.add('is-invalid');
        var firstGame = $('#game-picker [data-game]');
        if (firstGame) firstGame.focus();
        return;
      }
      if (err.field === 'date') {
        $('#session-date').setAttribute('aria-invalid', 'true');
        $('#session-date').focus();
        return;
      }
      if (err.index < 0) return;
      var row = state.draftRows[err.index];
      if (!row) return;
      var input = $('#player-rows [data-key="' + row.key + '"] [data-field="' + err.field + '"]');
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
      }
    });
  }

  function resetForm(opts) {
    var silent = opts && opts.silent;
    state.editingId = null;
    state.draftGame = null;
    $('#session-form').reset();
    $('#session-date').value = todayKey();
    state.draftRows = emptyRows(4);
    renderRows();
    renderGamePicker();
    renderSuggestions();
    renderErrors([]);
    updateLiveSummary();
    updateDateHint();
    $('#add-title').textContent = 'جلسة جديدة';
    $('#save-session').lastChild.textContent = ' حفظ الجلسة';
    clearDraft();
    if (!silent) {
      var first = $('#game-picker [data-game]');
      if (first) first.focus();
    }
  }

  function startEdit(id) {
    var session = state.sessions.find(function (s) { return s.id === id; });
    if (!session) return;
    state.editingId = id;
    state.draftGame = L.isValidGame(session.game) ? session.game : 'hand';
    $('#session-date').value = session.date;
    state.draftRows = session.players.map(function (p) { return newRow(p.name, p.score); });
    renderRows();
    renderGamePicker();
    renderSuggestions();
    renderErrors([]);
    updateLiveSummary();
    updateDateHint();
    $('#add-title').textContent = 'تعديل الجلسة';
    $('#save-session').lastChild.textContent = ' حفظ التعديلات';
    setActiveTab('add');
    saveDraft();
  }

  function updateDateHint() {
    var value = $('#session-date').value;
    var hint = $('#date-hint');
    if (!L.isValidDateKey(value)) {
      hint.textContent = 'اختر تاريخًا صحيحًا.';
      return;
    }
    var rel = L.relativeDayLabel(value, todayKey());
    hint.textContent = (rel ? rel + ' · ' : '') + L.formatFullDate(value);
  }

  function submitForm(event) {
    event.preventDefault();
    if (!can('edit-sessions')) return;
    var dateKey = $('#session-date').value;
    var result = L.validateDraft(state.draftRows, dateKey, state.draftGame);
    if (!result.ok) {
      renderErrors(result.errors);
      markInvalid(result.errors);
      var box = $('#form-errors');
      if (box.scrollIntoView) box.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    var now = new Date().toISOString();
    var wasEditing = Boolean(state.editingId);
    var players = result.cleanedPlayers.map(function (p) {
      return { id: L.makeId('p'), name: p.name, score: p.score };
    });

    var session;
    if (state.editingId) {
      var existing = state.sessions.find(function (s) { return s.id === state.editingId; });
      session = {
        id: state.editingId,
        date: dateKey,
        game: state.draftGame,
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
        players: players
      };
      state.sessions = state.sessions.filter(function (s) { return s.id !== state.editingId; });
      state.sessions.push(session);
    } else {
      session = {
        id: L.makeId('s'),
        date: dateKey,
        game: state.draftGame,
        createdAt: now,
        updatedAt: null,
        players: players
      };
      state.sessions.push(session);
    }
    state.sessions = L.sortSessions(state.sessions);

    var saved = persistSessions();
    renderAll();
    resetForm({ silent: true });
    state.dayChipsDate = dateKey;
    state.periodAnchor = dateKey;
    setActiveTab('home');
    renderHome();
    if (saved) toast(wasEditing ? 'تم تحديث الجلسة' : 'تم حفظ الجلسة');
  }

  /* ------------------------------- Rendering -------------------------------- */

  function renderAll() {
    renderHome();
    renderHistory();
    renderData();
    renderSuggestions();
  }

  /* --------------------------------- Events --------------------------------- */

  function bindAuthEvents() {
    $('#auth-form').addEventListener('submit', submitAuth);
  }

  function bindGlobalEvents() {
    bindAuthEvents();

    document.addEventListener('click', function (event) {
      var closer = event.target.closest('[data-close-modal]');
      if (closer) closeModal(closer.closest('dialog'));
    });

    ['share-modal', 'confirm-modal'].forEach(function (id) {
      var dialog = document.getElementById(id);
      if (!dialog) return;
      dialog.addEventListener('click', function (event) {
        if (event.target === dialog) closeModal(dialog);
      });
      dialog.addEventListener('close', function () {
        if (id === 'confirm-modal') state.confirmAction = null;
        if (id === 'share-modal') state.shareSessionId = null;
      });
    });

    $('#confirm-yes').addEventListener('click', function () {
      var action = state.confirmAction;
      state.confirmAction = null;
      closeModal($('#confirm-modal'));
      if (action) action();
    });

    $('#copy-share').addEventListener('click', function () {
      copyText($('#share-text').textContent).then(function (ok) {
        toast(ok ? 'تم نسخ النتيجة' : 'تعذر النسخ — حدد النص وانسخه يدويًا', ok ? null : 'error');
      });
    });

    window.addEventListener('beforeinstallprompt', function (event) {
      event.preventDefault();
      deferredPrompt = event;
      if (!$('#app-root').hidden) $('#install-btn').hidden = false;
    });
    $('#install-btn').addEventListener('click', function () {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      deferredPrompt.userChoice.finally(function () {
        deferredPrompt = null;
        $('#install-btn').hidden = true;
      });
    });
    window.addEventListener('appinstalled', function () {
      deferredPrompt = null;
      $('#install-btn').hidden = true;
      toast('تم تثبيت التطبيق');
    });

    window.addEventListener('storage', function (event) {
      if (event.key === STORAGE_KEY) {
        state.sessions = loadSessions();
        if (appStarted) renderAll();
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && appStarted) {
        renderHome();
        updateDateHint();
      }
    });
  }

  function bindAppEvents() {
    var roleSelect = $('#new-user-role');
    roleOptions('editor').forEach(function (option) { roleSelect.append(option); });

    $$('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () { setActiveTab(btn.dataset.tab); });
      btn.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        var tabs = visibleTabs();
        var index = tabs.indexOf(btn.dataset.tab);
        if (index === -1) index = 0;
        var delta = event.key === 'ArrowLeft' ? 1 : -1; // RTL: left moves forward visually
        var next = tabs[(index + delta + tabs.length) % tabs.length];
        setActiveTab(next);
        var nextBtn = $('.tab[data-tab="' + next + '"]');
        if (nextBtn) nextBtn.focus();
      });
    });

    $('#user-chip').addEventListener('click', function () { setActiveTab('data'); });

    $$('[data-period-type]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.periodType = btn.dataset.periodType;
        renderChampion();
        renderLeaderboard();
      });
    });
    $$('[data-metric]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.metric = btn.dataset.metric;
        renderLeaderboard();
      });
    });
    $('#period-prev').addEventListener('click', function () {
      state.periodAnchor = L.navigateAnchor(state.periodType, state.periodAnchor, -1);
      renderChampion();
      renderLeaderboard();
    });
    $('#period-next').addEventListener('click', function () {
      state.periodAnchor = L.navigateAnchor(state.periodType, state.periodAnchor, 1);
      renderChampion();
      renderLeaderboard();
    });

    $('#day-chips').addEventListener('click', function (event) {
      var chip = event.target.closest('[data-day-chip]');
      if (!chip) return;
      state.dayChipsDate = chip.dataset.dayChip;
      renderToday();
    });
    $('#today-list').addEventListener('click', handleListClick);
    $('#history-list').addEventListener('click', handleListClick);
    $('#quick-add').addEventListener('click', function () { setActiveTab('add', { focusName: true }); });

    $$('[data-history-period]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.historyPeriod = btn.dataset.historyPeriod;
        state.historyAnchor = todayKey();
        renderHistory();
      });
    });
    $('#history-search').addEventListener('input', function (event) {
      state.historyQuery = event.target.value;
      renderHistory();
    });

    $$('#game-picker [data-game]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.draftGame = btn.dataset.game;
        renderGamePicker();
        renderRows();
        updateLiveSummary();
        saveDraft();
      });
    });

    $('#player-rows').addEventListener('input', function (event) {
      var input = event.target.closest('[data-field]');
      if (!input) return;
      var rowEl = input.closest('.player-row');
      var row = state.draftRows.find(function (r) { return r.key === rowEl.dataset.key; });
      if (!row) return;
      if (input.dataset.field === 'name') {
        if (input.value.length > MAX_NAME) input.value = input.value.slice(0, MAX_NAME);
        row.name = input.value;
      } else if (input.dataset.field === 'score') {
        row.score = input.value;
      }
      input.removeAttribute('aria-invalid');
      updateLiveSummary();
      saveDraft();
    });

    $('#player-rows').addEventListener('click', function (event) {
      var btn = event.target.closest('[data-remove-row]');
      if (!btn || btn.disabled) return;
      state.draftRows = state.draftRows.filter(function (r) { return r.key !== btn.dataset.removeRow; });
      renderRows();
      renderSuggestions();
      updateLiveSummary();
      saveDraft();
    });

    $('#add-row').addEventListener('click', function () {
      if (state.draftRows.length >= MAX_ROWS) {
        toast('الحد الأقصى ' + MAX_ROWS + ' لاعبًا في الجلسة');
        return;
      }
      var row = newRow();
      state.draftRows.push(row);
      renderRows(row.key);
      renderSuggestions();
      saveDraft();
    });

    $('#name-suggestions').addEventListener('click', function (event) {
      var chip = event.target.closest('[data-suggestion]');
      if (!chip) return;
      var name = chip.dataset.suggestion;
      var empty = state.draftRows.find(function (r) { return !L.cleanName(r.name); });
      if (empty) {
        empty.name = name;
        var input = $('#player-rows [data-key="' + empty.key + '"] [data-field="name"]');
        if (input) input.value = name;
      } else if (state.draftRows.length < MAX_ROWS) {
        state.draftRows.push(newRow(name));
        renderRows();
      }
      renderSuggestions();
      updateLiveSummary();
      saveDraft();
    });

    $('#session-date').addEventListener('change', function () {
      updateDateHint();
      saveDraft();
    });

    $('#session-form').addEventListener('submit', submitForm);
    $('#reset-form').addEventListener('click', function () { resetForm(); });

    $('#account-current').addEventListener('click', function (event) {
      if (event.target.closest('#logout-btn')) logout();
    });

    $('#users-list').addEventListener('change', function (event) {
      var select = event.target.closest('[data-role-for]');
      if (!select || !can('manage-users')) return;
      var user = auth.users.find(function (u) { return u.id === select.dataset.roleFor; });
      if (!user || (auth.currentUser && user.id === auth.currentUser.id)) return;
      if (!L.isValidRole(select.value)) return;
      user.role = select.value;
      persistUsers();
      renderUsersList();
      toast('تم تحديث صلاحية ' + user.username + ' إلى ' + L.roleLabel(user.role));
    });

    $('#users-list').addEventListener('click', function (event) {
      var btn = event.target.closest('[data-delete-user]');
      if (!btn || btn.disabled) return;
      deleteUser(btn.dataset.deleteUser);
    });

    $('#user-form').addEventListener('submit', submitUserForm);

    $('#export-json').addEventListener('click', function () {
      if (!can('export')) return;
      if (!state.sessions.length) { toast('لا توجد بيانات لتصديرها'); return; }
      var json = JSON.stringify(L.buildBackupObject(state.sessions), null, 2);
      downloadFile('shadda-backup-' + stamp() + '.json', json, 'application/json;charset=utf-8');
      toast('تم تنزيل النسخة الاحتياطية');
    });

    $('#export-csv').addEventListener('click', function () {
      if (!can('export')) return;
      if (!state.sessions.length) { toast('لا توجد بيانات لتصديرها'); return; }
      downloadFile('shadda-results-' + stamp() + '.csv', '\uFEFF' + buildCsv(state.sessions), 'text/csv;charset=utf-8');
      toast('تم تنزيل ملف CSV');
    });

    $('#import-file').addEventListener('change', function (event) {
      if (!can('manage-data')) { event.target.value = ''; return; }
      var file = event.target.files && event.target.files[0];
      event.target.value = '';
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var parsed;
        try {
          parsed = L.parseBackup(String(reader.result));
        } catch (err) {
          toast(err.message === 'invalid-json' ? 'الملف ليس JSON صالحًا' : 'صيغة الملف غير معروفة', 'error');
          return;
        }
        var existing = new Set(state.sessions.map(function (s) { return s.id; }));
        var added = 0;
        parsed.sessions.forEach(function (session) {
          if (existing.has(session.id)) return;
          existing.add(session.id);
          state.sessions.push(session);
          added += 1;
        });
        state.sessions = L.sortSessions(state.sessions);
        persistSessions();
        renderAll();
        var skipped = parsed.skipped + (parsed.sessions.length - added);
        toast('تم استيراد ' + added + ' ' + plural(added, 'جلسة', 'جلسات', 'جلسة') + (skipped ? ' وتخطي ' + skipped : ''));
      };
      reader.onerror = function () { toast('تعذر قراءة الملف', 'error'); };
      reader.readAsText(file);
    });

    $('#copy-all').addEventListener('click', function () {
      if (!can('export')) return;
      if (!state.sessions.length) { toast('لا توجد نتائج لنسخها'); return; }
      var text = L.sortSessions(state.sessions).slice().reverse().map(function (s) { return L.buildShareText(s); }).join('\n\n');
      copyText(text).then(function (ok) { toast(ok ? 'تم نسخ كل النتائج' : 'تعذر النسخ', ok ? null : 'error'); });
    });

    $('#clear-all').addEventListener('click', function () {
      if (!can('manage-data')) return;
      if (!state.sessions.length) { toast('لا توجد بيانات لحذفها'); return; }
      openConfirm({
        title: 'حذف كل البيانات',
        text: 'سيتم حذف ' + state.sessions.length + ' ' + plural(state.sessions.length, 'جلسة', 'جلسات', 'جلسة') +
          ' نهائيًا من هذا الجهاز. صدّر نسخة احتياطية أولًا إن كنت تحتاجها.',
        confirmLabel: 'حذف الكل',
        onConfirm: function () {
          state.sessions = [];
          persistSessions();
          renderAll();
          toast('تم حذف كل البيانات');
        }
      });
    });

    window.addEventListener('beforeunload', saveDraft);
  }

  /* --------------------------------- Export --------------------------------- */

  function csvCell(value) {
    var text = value === null || value === undefined ? '' : String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function buildCsv(sessions) {
    var header = ['التاريخ', 'الوقت', 'اللعبة', 'اللاعب', 'النقاط', 'الترتيب'];
    var lines = [header.map(csvCell).join(',')];
    L.sortSessions(sessions).slice().reverse().forEach(function (session) {
      var time = timeOf(session.createdAt);
      L.sessionSummary(session).forEach(function (p) {
        lines.push([session.date, time, L.gameLabel(session.game), p.name, p.score, p.rank].map(csvCell).join(','));
      });
    });
    return lines.join('\r\n');
  }

  function downloadFile(filename, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: filename, style: 'display:none' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  /* ---------------------------------- Init ---------------------------------- */

  function init() {
    state.sessions = loadSessions();
    auth.users = loadUsers();
    auth.currentUser = loadCurrentUser();

    var draft = loadDraft();
    if (draft) {
      state.draftRows = draft.rows.map(function (r) { return newRow(r.name, r.score); });
      state.draftGame = draft.game;
      if (draft.editingId && state.sessions.some(function (s) { return s.id === draft.editingId; })) {
        state.editingId = draft.editingId;
      }
      var dateInput = $('#session-date');
      if (dateInput) dateInput.value = L.isValidDateKey(draft.date) ? draft.date : todayKey();
    } else {
      state.draftRows = emptyRows(4);
      $('#session-date').value = todayKey();
    }

    if (state.editingId) {
      var session = state.sessions.find(function (s) { return s.id === state.editingId; });
      if (session) {
        state.draftGame = L.isValidGame(session.game) ? session.game : 'hand';
        $('#session-date').value = session.date;
        $('#add-title').textContent = 'تعديل الجلسة';
        $('#save-session').lastChild.textContent = ' حفظ التعديلات';
      }
    }

    bindGlobalEvents();
    renderRows();
    renderGamePicker();
    updateDateHint();
    updateLiveSummary();

    if (!auth.users.length) showAuth('setup');
    else if (!auth.currentUser) showAuth('login');
    else enterApp();

    if (!hasStorage) {
      toast('تنبيه: التخزين المحلي غير متاح، ولن تُحفظ النتائج بعد الإغلاق', 'error');
    }

    if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () { /* offline support is optional */ });
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
