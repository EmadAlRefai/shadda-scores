/*
 * Shadda Scores — pure business logic (no DOM, no storage).
 * Works in the browser (window.ShaddaLogic) and in Node (module.exports) for tests.
 *
 * Session shape (v2):
 *   { id, date: 'YYYY-MM-DD', createdAt, updatedAt, game: 'hand' | 'trix',
 *     players: [{ id, name, score }] }
 *
 * Old v1 sessions stored both `hand` and `trix` per player; they are migrated
 * transparently into one or two v2 sessions when loading a backup/old storage.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShaddaLogic = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MONTHS = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
  ];
  var WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  var SCORE_LIMIT = 1000000;
  var PERIOD_TYPES = ['day', 'week', 'month'];
  var METRICS = ['total', 'wins'];
  var GAMES = ['hand', 'trix'];

  /* ------------------------------ Text & names ------------------------------ */

  function cleanName(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  /**
   * Key used to match a player across sessions:
   * trims, removes diacritics/tatweel, unifies alef/ya/ta-marbuta and lowercases Latin.
   */
  function normalizeName(value) {
    return cleanName(value)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .toLowerCase();
  }

  function playerCountLabel(count) {
    if (count === 0) return 'لا يوجد لاعبون';
    if (count === 1) return 'لاعب واحد';
    if (count === 2) return 'لاعبان';
    if (count >= 3 && count <= 10) return count + ' لاعبين';
    return count + ' لاعبًا';
  }

  function gameLabel(game) {
    if (game === 'hand') return 'هاند';
    if (game === 'trix') return 'تركس';
    return '';
  }

  function isValidGame(game) {
    return GAMES.indexOf(game) !== -1;
  }

  /* --------------------------------- Scores --------------------------------- */

  function toLatinDigits(text) {
    return String(text)
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
  }

  /**
   * Parses one score. Empty means zero. Accepts Arabic-Indic digits, "+5", "-3".
   * Returns { ok, value, empty }.
   */
  function parseScore(raw) {
    if (raw === null || raw === undefined) return { ok: true, value: 0, empty: true };
    var s = toLatinDigits(String(raw)).trim();
    if (s === '') return { ok: true, value: 0, empty: true };
    s = s.replace(/[٬,،]/g, '').replace(/[−–—]/g, '-');
    if (!/^[+-]?\d+$/.test(s)) return { ok: false, value: 0, empty: false };
    var n = Number(s);
    if (!Number.isSafeInteger(n) || Math.abs(n) > SCORE_LIMIT) {
      return { ok: false, value: 0, empty: false };
    }
    return { ok: true, value: n === 0 ? 0 : n, empty: false };
  }

  function formatNumber(n) {
    var value = Number(n);
    if (!Number.isFinite(value)) return '0';
    return value.toLocaleString('en-US');
  }

  /* ------------------------------- Date helpers ------------------------------ */

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toDateKey(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function todayKey() {
    return toDateKey(new Date());
  }

  function isValidDateKey(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    var parts = key.split('-').map(Number);
    var d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
    return d.getFullYear() === parts[0] && d.getMonth() === parts[1] - 1 && d.getDate() === parts[2];
  }

  /** Parses YYYY-MM-DD as local noon (avoids DST/midnight surprises). */
  function parseDateKey(key) {
    if (!isValidDateKey(key)) return null;
    var parts = key.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  }

  function addDaysKey(key, days) {
    var d = parseDateKey(key);
    if (!d) return key;
    d.setDate(d.getDate() + days);
    return toDateKey(d);
  }

  /** Week starts on Sunday. */
  function startOfWeekKey(key) {
    var d = parseDateKey(key);
    if (!d) return key;
    d.setDate(d.getDate() - d.getDay());
    return toDateKey(d);
  }

  function formatFullDate(key) {
    var d = parseDateKey(key);
    if (!d) return '';
    return WEEKDAYS[d.getDay()] + '، ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function formatShortDate(key) {
    var d = parseDateKey(key);
    if (!d) return '';
    return d.getDate() + ' ' + MONTHS[d.getMonth()];
  }

  function formatDayBadge(key) {
    var d = parseDateKey(key);
    if (!d) return { day: '', month: '' };
    return { day: String(d.getDate()), month: MONTHS[d.getMonth()] };
  }

  function relativeDayLabel(key, today) {
    if (key === today) return 'اليوم';
    if (key === addDaysKey(today, -1)) return 'أمس';
    if (key === addDaysKey(today, 1)) return 'غدًا';
    return '';
  }

  /* --------------------------------- Periods --------------------------------- */

  function periodStartKey(type, key) {
    if (type === 'week') return startOfWeekKey(key);
    if (type === 'month') {
      var d = parseDateKey(key);
      if (!d) return key;
      return toDateKey(new Date(d.getFullYear(), d.getMonth(), 1, 12));
    }
    return key;
  }

  function getPeriodRange(type, anchorKey, today) {
    if (PERIOD_TYPES.indexOf(type) === -1) type = 'day';
    var todayK = isValidDateKey(today) ? today : todayKey();
    var anchor = isValidDateKey(anchorKey) ? anchorKey : todayK;
    var start = anchor;
    var end = anchor;
    var label = '';

    if (type === 'week') {
      start = startOfWeekKey(anchor);
      end = addDaysKey(start, 6);
      var a = parseDateKey(start);
      var b = parseDateKey(end);
      if (a.getFullYear() === b.getFullYear()) {
        if (a.getMonth() === b.getMonth()) {
          label = a.getDate() + ' – ' + b.getDate() + ' ' + MONTHS[a.getMonth()] + ' ' + a.getFullYear();
        } else {
          label = a.getDate() + ' ' + MONTHS[a.getMonth()] + ' – ' + b.getDate() + ' ' + MONTHS[b.getMonth()] + ' ' + a.getFullYear();
        }
      } else {
        label = a.getDate() + ' ' + MONTHS[a.getMonth()] + ' ' + a.getFullYear() +
          ' – ' + b.getDate() + ' ' + MONTHS[b.getMonth()] + ' ' + b.getFullYear();
      }
    } else if (type === 'month') {
      var m = parseDateKey(anchor);
      var first = new Date(m.getFullYear(), m.getMonth(), 1, 12);
      var last = new Date(m.getFullYear(), m.getMonth() + 1, 0, 12);
      start = toDateKey(first);
      end = toDateKey(last);
      label = MONTHS[m.getMonth()] + ' ' + m.getFullYear();
    } else {
      label = formatFullDate(anchor);
    }

    var currentStart = periodStartKey(type, todayK);
    return {
      type: type,
      anchor: anchor,
      start: start,
      end: end,
      label: label,
      isCurrent: start === currentStart,
      relative: type === 'day' ? relativeDayLabel(anchor, todayK) : ''
    };
  }

  function navigateAnchor(type, anchorKey, direction) {
    var dir = direction < 0 ? -1 : 1;
    if (type === 'week') return addDaysKey(anchorKey, 7 * dir);
    if (type === 'month') {
      var d = parseDateKey(anchorKey);
      if (!d) return anchorKey;
      return toDateKey(new Date(d.getFullYear(), d.getMonth() + dir, 1, 12));
    }
    return addDaysKey(anchorKey, dir);
  }

  function periodTypeLabel(type) {
    if (type === 'week') return 'الأسبوع';
    if (type === 'month') return 'الشهر';
    return 'اليوم';
  }

  function championTitle(type) {
    if (type === 'week') return 'بطل الأسبوع';
    if (type === 'month') return 'بطل الشهر';
    return 'بطل اليوم';
  }

  /* ------------------------------ Session logic ------------------------------ */

  /**
   * Returns session players sorted by score (desc), with competition ranks (1,1,3...).
   * Ties keep their original entry order.
   */
  function sessionSummary(session) {
    var players = (session && Array.isArray(session.players) ? session.players : []).map(function (p, index) {
      var score = Number(p.score);
      if (!Number.isFinite(score)) score = 0;
      return {
        id: p.id,
        name: cleanName(p.name),
        score: score,
        rank: 0,
        _index: index
      };
    });
    players.sort(function (a, b) {
      return (b.score - a.score) || (a._index - b._index);
    });
    var previous = null;
    var previousRank = 0;
    players.forEach(function (p, i) {
      if (previous === null || p.score !== previous) {
        previousRank = i + 1;
        previous = p.score;
      }
      p.rank = previousRank;
    });
    return players.map(function (p) {
      return { id: p.id, name: p.name, score: p.score, rank: p.rank };
    });
  }

  function getSessionWinners(session) {
    return sessionSummary(session).filter(function (p) { return p.rank === 1; });
  }

  function sortSessions(sessions) {
    return (Array.isArray(sessions) ? sessions.slice() : []).sort(function (a, b) {
      var byDate = String(b.date || '').localeCompare(String(a.date || ''));
      if (byDate !== 0) return byDate;
      var byCreated = String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      if (byCreated !== 0) return byCreated;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
  }

  /**
   * Aggregates players across sessions (hand and trix combined).
   * metric = 'total' -> highest sum of points wins.
   * metric = 'wins'  -> most session wins (rank 1 in a session) wins.
   * Returns rows sorted by the chosen metric, each with a competition rank.
   */
  function aggregate(sessions, metric) {
    var useWins = metric === 'wins';
    var ordered = (Array.isArray(sessions) ? sessions.slice() : []).sort(function (a, b) {
      var byDate = String(a.date || '').localeCompare(String(b.date || ''));
      if (byDate !== 0) return byDate;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
    var map = new Map();

    ordered.forEach(function (session) {
      var summary = sessionSummary(session);
      var winners = {};
      summary.forEach(function (p) {
        if (p.rank === 1) winners[normalizeName(p.name)] = true;
      });
      var game = isValidGame(session.game) ? session.game : 'hand';
      summary.forEach(function (p) {
        var key = normalizeName(p.name);
        if (!key) return;
        var row = map.get(key);
        if (!row) {
          row = {
            key: key, name: cleanName(p.name),
            hand: 0, trix: 0, total: 0, sessions: 0, wins: 0,
            handSessions: 0, trixSessions: 0,
            lastDate: session.date || '', lastAt: String(session.createdAt || '')
          };
          map.set(key, row);
        }
        row.name = cleanName(p.name);
        if (game === 'hand') { row.hand += p.score; row.handSessions += 1; }
        else { row.trix += p.score; row.trixSessions += 1; }
        row.total += p.score;
        row.sessions += 1;
        row.wins += winners[key] ? 1 : 0;
        row.lastDate = session.date || '';
        row.lastAt = String(session.createdAt || '');
      });
    });

    var rows = Array.from(map.values());
    var primary = useWins ? function (r) { return r.wins; } : function (r) { return r.total; };
    var secondary = useWins ? function (r) { return r.total; } : function (r) { return r.wins; };

    rows.sort(function (a, b) {
      return (primary(b) - primary(a)) || (secondary(b) - secondary(a)) ||
        a.name.localeCompare(b.name, 'ar');
    });

    var previousValue = null;
    var previousRank = 0;
    rows.forEach(function (row, i) {
      var value = primary(row);
      if (previousValue === null || value !== previousValue) {
        previousRank = i + 1;
        previousValue = value;
      }
      row.rank = previousRank;
    });
    return rows;
  }

  /**
   * Distinct players seen in history, most frequent first (used for quick-add chips).
   */
  function getRoster(sessions) {
    var map = new Map();
    (Array.isArray(sessions) ? sessions : []).forEach(function (session) {
      (Array.isArray(session.players) ? session.players : []).forEach(function (p) {
        var name = cleanName(p.name);
        var key = normalizeName(name);
        if (!key) return;
        var row = map.get(key);
        if (!row) {
          row = { key: key, name: name, count: 0, lastDate: '', lastAt: '' };
          map.set(key, row);
        }
        row.name = name;
        row.count += 1;
        var at = String(session.createdAt || '');
        if ((session.date || '') > row.lastDate || ((session.date || '') === row.lastDate && at >= row.lastAt)) {
          row.lastDate = session.date || '';
          row.lastAt = at;
        }
      });
    });
    return Array.from(map.values()).sort(function (a, b) {
      return (b.count - a.count) || String(b.lastDate).localeCompare(String(a.lastDate)) ||
        a.name.localeCompare(b.name, 'ar');
    });
  }

  /** History filter: period ('all' | 'day' | 'week' | 'month') anchored at `anchor`, plus name search. */
  function filterSessions(sessions, options) {
    var opts = options || {};
    var period = opts.period || 'all';
    var today = isValidDateKey(opts.today) ? opts.today : todayKey();
    var range = null;
    if (period !== 'all') range = getPeriodRange(period, opts.anchor || today, today);
    var query = normalizeName(opts.query || '');
    return sortSessions(sessions).filter(function (session) {
      if (range && (session.date < range.start || session.date > range.end)) return false;
      if (query) {
        var found = (Array.isArray(session.players) ? session.players : []).some(function (p) {
          return normalizeName(p.name).indexOf(query) !== -1;
        });
        if (!found) return false;
      }
      return true;
    });
  }

  /* ------------------------------- Validation ------------------------------- */

  /**
   * Validates the draft form rows ({ name, score } where score is a raw string).
   * Completely blank rows are ignored. Returns { ok, errors, cleanedPlayers }.
   */
  function validateDraft(rows, dateKey, game) {
    var errors = [];
    var cleaned = [];
    var seen = new Map();

    if (!isValidGame(game)) {
      errors.push({ index: -1, field: 'game', message: 'اختر اللعبة أولًا: هاند أو تركس.' });
    }
    if (!isValidDateKey(dateKey)) {
      errors.push({ index: -1, field: 'date', message: 'تاريخ الجلسة غير صالح.' });
    }

    (Array.isArray(rows) ? rows : []).forEach(function (row, i) {
      var name = cleanName(row && row.name);
      var scoreRaw = row && row.score != null ? String(row.score).trim() : '';

      if (!name && !scoreRaw) return;
      if (!name) {
        errors.push({ index: i, field: 'name', message: 'اللاعب في الصف ' + (i + 1) + ': اكتب الاسم أولًا.' });
        return;
      }

      var score = parseScore(scoreRaw);
      var rowOk = true;
      if (!score.ok) {
        errors.push({ index: i, field: 'score', message: 'نتيجة اللاعب «' + name + '» غير صالحة. أدخل عددًا صحيحًا.' });
        rowOk = false;
      }

      var key = normalizeName(name);
      if (seen.has(key)) {
        errors.push({ index: i, field: 'name', message: 'الاسم «' + name + '» مكرر في نفس الجلسة. استخدم اسمًا مختلفًا لكل لاعب.' });
        rowOk = false;
      }
      if (!rowOk) return;

      seen.set(key, i);
      cleaned.push({ name: name, score: score.value });
    });

    if (cleaned.length < 2 && errors.length === 0) {
      errors.push({ index: -1, field: 'general', message: 'أضف لاعبين اثنين على الأقل لحفظ الجلسة.' });
    }

    return { ok: errors.length === 0, errors: errors, cleanedPlayers: cleaned };
  }

  /* ------------------------- Backup / import / sharing ------------------------ */

  function makeId(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' +
      Math.random().toString(36).slice(2, 8);
  }

  function sanitizePlayersV2(players) {
    if (!Array.isArray(players) || players.length < 2) return null;
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < players.length; i++) {
      var p = players[i];
      if (!p || typeof p !== 'object') return null;
      var name = cleanName(p.name);
      var key = normalizeName(name);
      if (!key || seen[key]) return null;
      seen[key] = true;
      var score = parseScore(p.score === null || p.score === undefined ? 0 : p.score);
      if (!score.ok) return null;
      out.push({
        id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : makeId('p'),
        name: name,
        score: score.value
      });
    }
    return out;
  }

  /**
   * Converts one raw stored session into one or two v2 sessions.
   * Accepts v2 ({ game, players:[{score}] }) and legacy v1 ({ players:[{hand,trix}] }).
   * Returns [] when the entry is invalid.
   */
  function migrateSession(raw) {
    if (!raw || typeof raw !== 'object' || !isValidDateKey(raw.date)) return [];
    var players = Array.isArray(raw.players) ? raw.players : [];
    if (players.length < 2) return [];

    var baseId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : makeId('s');
    var createdAt = typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : raw.date + 'T12:00:00.000Z';
    var updatedAt = typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : null;

    var hasScore = players.some(function (p) { return p && p.score !== undefined; });
    var hasLegacy = players.some(function (p) { return p && (p.hand !== undefined || p.trix !== undefined); });

    if (hasScore || !hasLegacy) {
      var game = isValidGame(raw.game) ? raw.game : 'hand';
      var cleaned = sanitizePlayersV2(players);
      if (!cleaned) return [];
      return [{
        id: baseId, date: raw.date, createdAt: createdAt, updatedAt: updatedAt,
        game: game, players: cleaned
      }];
    }

    // Legacy v1 session: split into a hand session and/or a trix session.
    var seen = Object.create(null);
    var converted = { hand: [], trix: [] };
    for (var i = 0; i < players.length; i++) {
      var p = players[i];
      if (!p || typeof p !== 'object') return [];
      var name = cleanName(p.name);
      var key = normalizeName(name);
      if (!key || seen[key]) return [];
      seen[key] = true;
      var hand = parseScore(p.hand === null || p.hand === undefined ? 0 : p.hand);
      var trix = parseScore(p.trix === null || p.trix === undefined ? 0 : p.trix);
      if (!hand.ok || !trix.ok) return [];
      converted.hand.push({ id: makeId('p'), name: name, score: hand.value });
      converted.trix.push({ id: makeId('p'), name: name, score: trix.value });
    }

    var handAllZero = converted.hand.every(function (p) { return p.score === 0; });
    var trixAllZero = converted.trix.every(function (p) { return p.score === 0; });
    var out = [];
    GAMES.forEach(function (game) {
      if (game === 'hand' && handAllZero && !trixAllZero) return;
      if (game === 'trix' && trixAllZero) return;
      out.push({
        id: game === 'hand' ? baseId : baseId + '-trix',
        date: raw.date,
        createdAt: createdAt,
        updatedAt: updatedAt,
        game: game,
        players: converted[game].map(function (p) { return { id: p.id, name: p.name, score: p.score }; })
      });
    });
    return out;
  }

  /**
   * Accepts JSON text or an already-parsed object. Returns { sessions, skipped }.
   * Throws Error('invalid-json') or Error('invalid-format') when the file is unusable.
   */
  function parseBackup(input) {
    var data = input;
    if (typeof input === 'string') {
      try {
        data = JSON.parse(input.replace(/^\uFEFF/, ''));
      } catch (err) {
        throw new Error('invalid-json');
      }
    }
    var rawSessions;
    if (Array.isArray(data)) rawSessions = data;
    else if (data && typeof data === 'object' && Array.isArray(data.sessions)) rawSessions = data.sessions;
    else throw new Error('invalid-format');

    var sessions = [];
    var skipped = 0;
    var ids = Object.create(null);
    rawSessions.forEach(function (raw) {
      var migrated = migrateSession(raw);
      if (!migrated.length) {
        skipped += 1;
        return;
      }
      migrated.forEach(function (session) {
        if (ids[session.id]) {
          skipped += 1;
          return;
        }
        ids[session.id] = true;
        sessions.push(session);
      });
    });
    return { sessions: sessions, skipped: skipped };
  }

  function buildBackupObject(sessions) {
    return {
      app: 'shadda-scores',
      version: 2,
      exportedAt: new Date().toISOString(),
      sessions: Array.isArray(sessions) ? sessions : []
    };
  }

  function buildShareText(session) {
    var summary = sessionSummary(session);
    var winners = summary.filter(function (p) { return p.rank === 1; });
    var lines = ['🃏 شدّة — جلسة ' + gameLabel(session.game) + ' · ' + formatFullDate(session.date)];
    summary.forEach(function (p) {
      lines.push(p.rank + '. ' + p.name + ' — ' + p.score + ' نقطة');
    });
    var winnerNames = winners.map(function (p) { return p.name; }).join('، ');
    lines.push((winners.length > 1 ? '🏆 تعادل في الصدارة: ' : '🏆 الفائز: ') + winnerNames +
      ' (' + (summary.length ? summary[0].score : 0) + ' نقطة)');
    return lines.join('\n');
  }

  /* --------------------------------- Users ---------------------------------- */

  var ROLE_DEFS = [
    { id: 'admin', label: 'مدير', description: 'كل الصلاحيات: الجلسات والبيانات وإدارة المستخدمين' },
    { id: 'editor', label: 'مشرف', description: 'إضافة وتعديل وحذف الجلسات وتصدير النتائج' },
    { id: 'viewer', label: 'مشاهد', description: 'عرض النتائج فقط' }
  ];
  var ROLE_PERMISSIONS = {
    admin: ['view', 'edit-sessions', 'export', 'manage-data', 'manage-users'],
    editor: ['view', 'edit-sessions', 'export'],
    viewer: ['view']
  };

  function isValidRole(role) {
    return ROLE_DEFS.some(function (r) { return r.id === role; });
  }

  function roleLabel(role) {
    var def = ROLE_DEFS.find(function (r) { return r.id === role; });
    return def ? def.label : '';
  }

  function can(role, permission) {
    return (ROLE_PERMISSIONS[role] || []).indexOf(permission) !== -1;
  }

  function normalizeUsername(username) {
    return cleanName(username).toLowerCase();
  }

  function validateUsername(username, existingUsernames) {
    var name = cleanName(username);
    if (name.length < 2) return 'اسم المستخدم قصير جدًا (حرفان على الأقل).';
    if (name.length > 24) return 'اسم المستخدم طويل جدًا (24 حرفًا كحد أقصى).';
    if (/[\u0000-\u001f\u007f]/.test(name)) return 'اسم المستخدم يحتوي محارف غير مسموحة.';
    var key = normalizeUsername(name);
    var exists = (existingUsernames || []).some(function (u) { return normalizeUsername(u) === key; });
    if (exists) return 'اسم المستخدم مستخدم بالفعل.';
    return null;
  }

  function validatePassword(password, confirm) {
    var value = String(password == null ? '' : password);
    if (value.length < 6) return 'كلمة المرور قصيرة (6 محارف على الأقل).';
    if (value.length > 128) return 'كلمة المرور طويلة جدًا.';
    if (confirm !== undefined && value !== String(confirm)) return 'كلمتا المرور غير متطابقتين.';
    return null;
  }

  /* ------------------------------ Password hash ------------------------------ */

  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function utf8Bytes(text) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(String(text)));
    var encoded = unescape(encodeURIComponent(String(text)));
    var bytes = [];
    for (var i = 0; i < encoded.length; i++) bytes.push(encoded.charCodeAt(i));
    return bytes;
  }

  function rotr(x, n) {
    return ((x >>> n) | (x << (32 - n))) >>> 0;
  }

  function sha256Hex(message) {
    var bytes = utf8Bytes(message);
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var hi = Math.floor(bitLen / 0x100000000);
    var lo = bitLen >>> 0;
    [hi, lo].forEach(function (word) {
      bytes.push((word >>> 24) & 0xff, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff);
    });

    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Array(64);

    for (var offset = 0; offset < bytes.length; offset += 64) {
      for (var i = 0; i < 16; i++) {
        w[i] = ((bytes[offset + i * 4] << 24) | (bytes[offset + i * 4 + 1] << 16) |
          (bytes[offset + i * 4 + 2] << 8) | bytes[offset + i * 4 + 3]) >>> 0;
      }
      for (i = 16; i < 64; i++) {
        var s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
        var s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }

      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
        var ch = ((e & f) ^ (~e & g)) >>> 0;
        var temp1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
        var S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
        var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        var temp2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + hh) >>> 0;
    }

    return H.map(function (x) { return x.toString(16).padStart(8, '0'); }).join('');
  }

  function randomHex(byteCount) {
    var bytes = new Uint8Array(byteCount);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < byteCount; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  var HASH_ITERATIONS = 25000;

  /** Iterated salted SHA-256. This is a local-only deterrent, not server-grade auth. */
  function hashPassword(password, salt, iterations) {
    var rounds = iterations || HASH_ITERATIONS;
    var digest = sha256Hex(salt + ':' + password);
    for (var i = 1; i < rounds; i++) digest = sha256Hex(digest + ':' + salt);
    return digest;
  }

  function makePasswordRecord(password, salt, iterations) {
    var s = salt || randomHex(16);
    var rounds = iterations || HASH_ITERATIONS;
    return { algo: 'sha256-iter', salt: s, iterations: rounds, hash: hashPassword(password, s, rounds) };
  }

  function verifyPasswordRecord(password, record) {
    if (!record || typeof record.hash !== 'string' || typeof record.salt !== 'string') return false;
    return hashPassword(password, record.salt, Number(record.iterations) || HASH_ITERATIONS) === record.hash;
  }

  return {
    MONTHS: MONTHS,
    WEEKDAYS: WEEKDAYS,
    SCORE_LIMIT: SCORE_LIMIT,
    PERIOD_TYPES: PERIOD_TYPES,
    METRICS: METRICS,
    GAMES: GAMES,
    ROLE_DEFS: ROLE_DEFS,
    HASH_ITERATIONS: HASH_ITERATIONS,
    cleanName: cleanName,
    normalizeName: normalizeName,
    playerCountLabel: playerCountLabel,
    gameLabel: gameLabel,
    isValidGame: isValidGame,
    parseScore: parseScore,
    formatNumber: formatNumber,
    toDateKey: toDateKey,
    todayKey: todayKey,
    isValidDateKey: isValidDateKey,
    parseDateKey: parseDateKey,
    addDaysKey: addDaysKey,
    startOfWeekKey: startOfWeekKey,
    formatFullDate: formatFullDate,
    formatShortDate: formatShortDate,
    formatDayBadge: formatDayBadge,
    relativeDayLabel: relativeDayLabel,
    periodStartKey: periodStartKey,
    getPeriodRange: getPeriodRange,
    navigateAnchor: navigateAnchor,
    periodTypeLabel: periodTypeLabel,
    championTitle: championTitle,
    sessionSummary: sessionSummary,
    getSessionWinners: getSessionWinners,
    sortSessions: sortSessions,
    aggregate: aggregate,
    getRoster: getRoster,
    filterSessions: filterSessions,
    validateDraft: validateDraft,
    makeId: makeId,
    migrateSession: migrateSession,
    parseBackup: parseBackup,
    buildBackupObject: buildBackupObject,
    buildShareText: buildShareText,
    ROLE_PERMISSIONS: ROLE_PERMISSIONS,
    isValidRole: isValidRole,
    roleLabel: roleLabel,
    can: can,
    normalizeUsername: normalizeUsername,
    validateUsername: validateUsername,
    validatePassword: validatePassword,
    sha256Hex: sha256Hex,
    randomHex: randomHex,
    hashPassword: hashPassword,
    makePasswordRecord: makePasswordRecord,
    verifyPasswordRecord: verifyPasswordRecord
  };
});
