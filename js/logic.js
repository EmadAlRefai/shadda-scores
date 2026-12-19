/*
 * Shadda Scores — pure business logic (no DOM, no storage).
 * Works in the browser (window.ShaddaLogic) and in Node (module.exports) for tests.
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
   * Returns session players sorted by total (desc), with competition ranks (1,1,3...).
   * Ties keep their original entry order.
   */
  function sessionSummary(session) {
    var players = (session && Array.isArray(session.players) ? session.players : []).map(function (p, index) {
      var hand = Number(p.hand) || 0;
      var trix = Number(p.trix) || 0;
      return {
        id: p.id,
        name: cleanName(p.name),
        hand: hand,
        trix: trix,
        total: hand + trix,
        rank: 0,
        _index: index
      };
    });
    players.sort(function (a, b) {
      return (b.total - a.total) || (a._index - b._index);
    });
    var previous = null;
    var previousRank = 0;
    players.forEach(function (p, i) {
      if (previous === null || p.total !== previous) {
        previousRank = i + 1;
        previous = p.total;
      }
      p.rank = previousRank;
    });
    return players.map(function (p) {
      return { id: p.id, name: p.name, hand: p.hand, trix: p.trix, total: p.total, rank: p.rank };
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
   * Aggregates players across sessions.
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
      summary.forEach(function (p) {
        var key = normalizeName(p.name);
        if (!key) return;
        var row = map.get(key);
        if (!row) {
          row = {
            key: key, name: cleanName(p.name),
            hand: 0, trix: 0, total: 0, sessions: 0, wins: 0,
            lastDate: session.date || '', lastAt: String(session.createdAt || '')
          };
          map.set(key, row);
        }
        row.name = cleanName(p.name);
        row.hand += p.hand;
        row.trix += p.trix;
        row.total += p.hand + p.trix;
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
   * Validates the draft form rows ({ name, hand, trix } where scores are raw strings).
   * Completely blank rows are ignored. Returns { ok, errors, cleanedPlayers }.
   */
  function validateDraft(rows, dateKey) {
    var errors = [];
    var cleaned = [];
    var seen = new Map();

    if (!isValidDateKey(dateKey)) {
      errors.push({ index: -1, field: 'date', message: 'تاريخ الجلسة غير صالح.' });
    }

    (Array.isArray(rows) ? rows : []).forEach(function (row, i) {
      var name = cleanName(row && row.name);
      var handRaw = row && row.hand != null ? String(row.hand).trim() : '';
      var trixRaw = row && row.trix != null ? String(row.trix).trim() : '';

      if (!name && !handRaw && !trixRaw) return;
      if (!name) {
        errors.push({ index: i, field: 'name', message: 'اللاعب في الصف ' + (i + 1) + ': اكتب الاسم أولًا.' });
        return;
      }

      var hand = parseScore(handRaw);
      var trix = parseScore(trixRaw);
      var rowOk = true;
      if (!hand.ok) {
        errors.push({ index: i, field: 'hand', message: 'نتيجة الهاند للاعب «' + name + '» غير صالحة. أدخل عددًا صحيحًا.' });
        rowOk = false;
      }
      if (!trix.ok) {
        errors.push({ index: i, field: 'trix', message: 'نتيجة التركس للاعب «' + name + '» غير صالحة. أدخل عددًا صحيحًا.' });
        rowOk = false;
      }

      var key = normalizeName(name);
      if (seen.has(key)) {
        errors.push({ index: i, field: 'name', message: 'الاسم «' + name + '» مكرر في نفس الجلسة. استخدم اسمًا مختلفًا لكل لاعب.' });
        rowOk = false;
      }
      if (!rowOk) return;

      seen.set(key, i);
      cleaned.push({ name: name, hand: hand.value, trix: trix.value });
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

  function sanitizeImportedSession(raw, index) {
    if (!raw || typeof raw !== 'object') return null;
    if (!isValidDateKey(raw.date)) return null;
    if (!Array.isArray(raw.players) || raw.players.length < 2) return null;

    var seen = {};
    var players = [];
    for (var i = 0; i < raw.players.length; i++) {
      var p = raw.players[i];
      if (!p || typeof p !== 'object') return null;
      var name = cleanName(p.name);
      var key = normalizeName(name);
      if (!key || seen[key]) return null;
      seen[key] = true;

      var handRaw = p.hand === null || p.hand === undefined ? 0 : p.hand;
      var trixRaw = p.trix === null || p.trix === undefined ? 0 : p.trix;
      var hand = parseScore(handRaw);
      var trix = parseScore(trixRaw);
      if (!hand.ok || !trix.ok) return null;

      players.push({
        id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : makeId('p'),
        name: name,
        hand: hand.value,
        trix: trix.value
      });
    }

    var id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : makeId('s');
    var fallbackTime = raw.date + 'T12:00:00.000Z';
    return {
      id: id,
      date: raw.date,
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : fallbackTime,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : null,
      players: players
    };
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
    var ids = {};
    rawSessions.forEach(function (raw, index) {
      var session = sanitizeImportedSession(raw, index);
      if (!session || ids[session.id]) {
        skipped += 1;
        return;
      }
      ids[session.id] = true;
      sessions.push(session);
    });
    return { sessions: sessions, skipped: skipped };
  }

  function buildBackupObject(sessions) {
    return {
      app: 'shadda-scores',
      version: 1,
      exportedAt: new Date().toISOString(),
      sessions: Array.isArray(sessions) ? sessions : []
    };
  }

  function buildShareText(session) {
    var summary = sessionSummary(session);
    var winners = summary.filter(function (p) { return p.rank === 1; });
    var lines = ['🃏 شدّة — جلسة ' + formatFullDate(session.date)];
    summary.forEach(function (p) {
      lines.push(p.rank + '. ' + p.name + ' — ' + p.total + ' نقطة (هاند ' + p.hand + ' | تركس ' + p.trix + ')');
    });
    var winnerNames = winners.map(function (p) { return p.name; }).join('، ');
    lines.push((winners.length > 1 ? '🏆 تعادل في الصدارة: ' : '🏆 الفائز: ') + winnerNames +
      ' (' + (summary.length ? summary[0].total : 0) + ' نقطة)');
    return lines.join('\n');
  }

  return {
    MONTHS: MONTHS,
    WEEKDAYS: WEEKDAYS,
    SCORE_LIMIT: SCORE_LIMIT,
    PERIOD_TYPES: PERIOD_TYPES,
    METRICS: METRICS,
    cleanName: cleanName,
    normalizeName: normalizeName,
    playerCountLabel: playerCountLabel,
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
    parseBackup: parseBackup,
    buildBackupObject: buildBackupObject,
    buildShareText: buildShareText
  };
});
