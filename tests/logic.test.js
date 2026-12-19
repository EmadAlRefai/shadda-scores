'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/logic.js');

function session(id, date, players, createdAt) {
  return {
    id,
    date,
    createdAt: createdAt || date + 'T12:00:00.000Z',
    players: players.map(([name, hand, trix], i) => ({ id: 'p' + i, name, hand, trix }))
  };
}

test('normalizeName unifies Arabic spellings and whitespace', () => {
  assert.equal(L.normalizeName('  أحمـــد   العلي '), L.normalizeName('احمد العلي'));
  assert.equal(L.normalizeName('سلمى'), L.normalizeName('سلمي'));
  assert.equal(L.normalizeName('ALI'), L.normalizeName('ali'));
  assert.equal(L.cleanName('  محمد   علي  '), 'محمد علي');
});

test('parseScore handles blanks, Arabic digits, negatives and invalid input', () => {
  assert.deepEqual(L.parseScore(''), { ok: true, value: 0, empty: true });
  assert.deepEqual(L.parseScore('  '), { ok: true, value: 0, empty: true });
  assert.deepEqual(L.parseScore(null), { ok: true, value: 0, empty: true });
  assert.deepEqual(L.parseScore('12'), { ok: true, value: 12, empty: false });
  assert.deepEqual(L.parseScore('+7'), { ok: true, value: 7, empty: false });
  assert.deepEqual(L.parseScore('-15'), { ok: true, value: -15, empty: false });
  assert.deepEqual(L.parseScore('−4'), { ok: true, value: -4, empty: false });
  assert.deepEqual(L.parseScore('١٢٣'), { ok: true, value: 123, empty: false });
  assert.deepEqual(L.parseScore('٤٢'), { ok: true, value: 42, empty: false });
  assert.deepEqual(L.parseScore('1,250'), { ok: true, value: 1250, empty: false });
  assert.deepEqual(L.parseScore('-0'), { ok: true, value: 0, empty: false });
  assert.equal(L.parseScore('-').ok, false);
  assert.equal(L.parseScore('12.5').ok, false);
  assert.equal(L.parseScore('abc').ok, false);
  assert.equal(L.parseScore('1 2').ok, false);
  assert.equal(L.parseScore('1000001').ok, false);
});

test('date helpers work with local keys and Sunday-based weeks', () => {
  assert.equal(L.isValidDateKey('2026-12-19'), true);
  assert.equal(L.isValidDateKey('2026-02-29'), false);
  assert.equal(L.isValidDateKey('2024-02-29'), true);
  assert.equal(L.isValidDateKey('2026-13-01'), false);
  assert.equal(L.addDaysKey('2026-12-31', 1), '2027-01-01');
  assert.equal(L.addDaysKey('2026-03-01', -1), '2026-02-28');
  // 2026-12-19 is a Saturday.
  assert.equal(L.startOfWeekKey('2026-12-19'), '2026-12-13');
  assert.equal(L.startOfWeekKey('2026-12-13'), '2026-12-13');
  assert.equal(L.formatFullDate('2026-12-19'), 'السبت، 19 ديسمبر 2026');
  assert.equal(L.relativeDayLabel('2026-12-19', '2026-12-19'), 'اليوم');
  assert.equal(L.relativeDayLabel('2026-12-18', '2026-12-19'), 'أمس');
  assert.equal(L.relativeDayLabel('2026-12-17', '2026-12-19'), '');
});

test('getPeriodRange computes day, week and month windows', () => {
  const today = '2026-12-19';
  const day = L.getPeriodRange('day', '2026-12-19', today);
  assert.equal(day.start, '2026-12-19');
  assert.equal(day.end, '2026-12-19');
  assert.equal(day.isCurrent, true);
  assert.equal(day.relative, 'اليوم');
  assert.equal(day.label, 'السبت، 19 ديسمبر 2026');

  const week = L.getPeriodRange('week', '2026-12-17', today);
  assert.equal(week.start, '2026-12-13');
  assert.equal(week.end, '2026-12-19');
  assert.equal(week.isCurrent, true);
  assert.equal(week.label, '13 – 19 ديسمبر 2026');

  const crossMonthWeek = L.getPeriodRange('week', '2026-12-31', today);
  assert.equal(crossMonthWeek.start, '2026-12-27');
  assert.equal(crossMonthWeek.end, '2027-01-02');
  assert.equal(crossMonthWeek.label, '27 ديسمبر 2026 – 2 يناير 2027');
  assert.equal(crossMonthWeek.isCurrent, false);

  const month = L.getPeriodRange('month', '2026-12-05', today);
  assert.equal(month.start, '2026-12-01');
  assert.equal(month.end, '2026-12-31');
  assert.equal(month.label, 'ديسمبر 2026');
  assert.equal(month.isCurrent, true);

  const feb = L.getPeriodRange('month', '2024-02-10', today);
  assert.equal(feb.end, '2024-02-29');

  assert.equal(L.navigateAnchor('day', '2026-12-31', 1), '2027-01-01');
  assert.equal(L.navigateAnchor('week', '2026-12-19', -1), '2026-12-12');
  assert.equal(L.navigateAnchor('month', '2026-12-19', 1), '2027-01-01');
  assert.equal(L.navigateAnchor('month', '2026-01-31', -1), '2025-12-01');
});

test('validateDraft ignores blank rows and returns cleaned players', () => {
  const rows = [
    { name: 'محمد', hand: '20', trix: '10' },
    { name: '', hand: '', trix: '' },
    { name: 'علي', hand: '', trix: '-5' },
    { name: 'خالد', hand: '١٢', trix: '٣' }
  ];
  const result = L.validateDraft(rows, '2026-12-19');
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.cleanedPlayers, [
    { name: 'محمد', hand: 20, trix: 10 },
    { name: 'علي', hand: 0, trix: -5 },
    { name: 'خالد', hand: 12, trix: 3 }
  ]);
});

test('validateDraft reports missing names, duplicates, bad scores and too few players', () => {
  const tooFew = L.validateDraft([
    { name: 'محمد', hand: '10', trix: '5' },
    { name: '', hand: '', trix: '' }
  ], '2026-12-19');
  assert.equal(tooFew.ok, false);
  assert.match(tooFew.errors[0].message, /لاعبين اثنين/);

  const scoreNoName = L.validateDraft([
    { name: '', hand: '5', trix: '' },
    { name: 'علي', hand: '1', trix: '1' }
  ], '2026-12-19');
  assert.equal(scoreNoName.ok, false);
  assert.equal(scoreNoName.errors[0].field, 'name');
  assert.equal(scoreNoName.errors[0].index, 0);

  const badScores = L.validateDraft([
    { name: 'محمد', hand: 'abc', trix: '1.5' },
    { name: 'علي', hand: '3', trix: '4' }
  ], '2026-12-19');
  assert.equal(badScores.ok, false);
  assert.equal(badScores.errors.length, 2);
  assert.equal(badScores.errors[0].field, 'hand');
  assert.equal(badScores.errors[1].field, 'trix');

  const duplicates = L.validateDraft([
    { name: 'أحمد', hand: '3', trix: '4' },
    { name: 'احمد', hand: '1', trix: '2' },
    { name: 'سالم', hand: '0', trix: '0' }
  ], '2026-12-19');
  assert.equal(duplicates.ok, false);
  assert.equal(duplicates.errors[0].field, 'name');
  assert.equal(duplicates.errors[0].index, 1);

  const badDate = L.validateDraft([
    { name: 'أ', hand: '1', trix: '2' },
    { name: 'ب', hand: '3', trix: '4' }
  ], '2026-02-30');
  assert.equal(badDate.ok, false);
  assert.equal(badDate.errors[0].field, 'date');
});

test('sessionSummary ranks players and shares ranks on ties', () => {
  const s = session('s1', '2026-12-19', [
    ['محمد', 20, 5],
    ['علي', 15, 10],
    ['خالد', 10, 3],
    ['سالم', 8, 5]
  ]);
  const summary = L.sessionSummary(s);
  assert.deepEqual(summary.map(p => [p.name, p.total, p.rank]), [
    ['محمد', 25, 1],
    ['علي', 25, 1],
    ['خالد', 13, 3],
    ['سالم', 13, 3]
  ]);
  assert.deepEqual(L.getSessionWinners(s).map(p => p.name), ['محمد', 'علي']);
});

test('aggregate totals and wins across sessions with normalized names', () => {
  const sessions = [
    session('s1', '2026-12-13', [['أحمد', 10, 2], ['علي', 5, 5], ['خالد', 0, 4]], '2026-12-13T10:00:00Z'),
    session('s2', '2026-12-15', [['احمد', 6, 4], ['علي', 20, 1], ['خالد', 2, 2]], '2026-12-15T10:00:00Z'),
    session('s3', '2026-12-19', [['أحمد', 8, 8], ['علي', 4, 1], ['خالد', 5, 5]], '2026-12-19T10:00:00Z')
  ];

  const byTotal = L.aggregate(sessions, 'total');
  assert.deepEqual(byTotal.map(r => [r.name, r.hand, r.trix, r.total, r.sessions, r.wins, r.rank]), [
    ['أحمد', 24, 14, 38, 3, 2, 1],
    ['علي', 29, 7, 36, 3, 1, 2],
    ['خالد', 7, 11, 18, 3, 0, 3]
  ]);

  const byWins = L.aggregate(sessions, 'wins');
  assert.deepEqual(byWins.map(r => [r.name, r.wins, r.total, r.rank]), [
    ['أحمد', 2, 38, 1],
    ['علي', 1, 36, 2],
    ['خالد', 0, 18, 3]
  ]);
});

test('aggregate ties: equal primary metric share rank 1', () => {
  const sessions = [
    session('s1', '2026-12-19', [['محمد', 12, 0], ['علي', 5, 5]], '2026-12-19T09:00:00Z'),
    session('s2', '2026-12-19', [['محمد', 1, 0], ['علي', 10, 0], ['خالد', 0, 0]], '2026-12-19T12:00:00Z')
  ];
  // Totals: علي 20, محمد 13, خالد 0. Wins: علي 1, محمد 1, خالد 0.
  const byTotal = L.aggregate(sessions, 'total');
  assert.deepEqual(byTotal.map(r => [r.name, r.total, r.rank]), [['علي', 20, 1], ['محمد', 13, 2], ['خالد', 0, 3]]);

  const byWins = L.aggregate(sessions, 'wins');
  assert.deepEqual(byWins.map(r => [r.name, r.wins, r.rank]), [['علي', 1, 1], ['محمد', 1, 1], ['خالد', 0, 3]]);
});

test('aggregate returns empty list for no sessions', () => {
  assert.deepEqual(L.aggregate([], 'total'), []);
  assert.deepEqual(L.aggregate([], 'wins'), []);
});

test('getRoster orders frequent players first and keeps latest spelling', () => {
  const sessions = [
    session('s1', '2026-12-18', [['أحمد', 1, 1], ['علي', 1, 1]], '2026-12-18T10:00:00Z'),
    session('s2', '2026-12-19', [['احمد', 2, 2], ['سالم', 1, 1]], '2026-12-19T10:00:00Z')
  ];
  const roster = L.getRoster(sessions);
  assert.equal(roster[0].name, 'احمد');
  assert.equal(roster[0].count, 2);
  assert.deepEqual(roster.slice(1).map(r => r.name).sort(), ['سالم', 'علي'].sort());
});

test('filterSessions filters by period and player name', () => {
  const today = '2026-12-19';
  const sessions = [
    session('s1', '2026-11-30', [['محمد', 1, 2]], '2026-11-30T10:00:00Z'),
    session('s2', '2026-12-13', [['علي', 3, 4]], '2026-12-13T10:00:00Z'),
    session('s3', '2026-12-19', [['محمد', 5, 6], ['سالم', 1, 1]], '2026-12-19T10:00:00Z')
  ];
  assert.deepEqual(L.filterSessions(sessions, { period: 'all', today }).map(s => s.id), ['s3', 's2', 's1']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'day', today }).map(s => s.id), ['s3']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'week', today }).map(s => s.id), ['s3', 's2']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'month', today }).map(s => s.id), ['s3', 's2']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'all', today, query: 'محمد' }).map(s => s.id), ['s3', 's1']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'all', today, query: 'غير موجود' }), []);
});

test('parseBackup validates, sanitizes and skips bad sessions', () => {
  const text = JSON.stringify({
    app: 'shadda-scores',
    version: 1,
    sessions: [
      { id: 'ok1', date: '2026-12-19', players: [{ name: 'محمد', hand: 10, trix: 5 }, { name: 'علي', hand: -2, trix: 3 }] },
      { id: 'ok1', date: '2026-12-19', players: [{ name: 'مكرر', hand: 1, trix: 1 }, { name: 'علي', hand: 2, trix: 2 }] },
      { id: 'bad1', date: '2026-13-40', players: [{ name: 'أ', hand: 1, trix: 1 }, { name: 'ب', hand: 1, trix: 1 }] },
      { id: 'bad2', date: '2026-12-19', players: [{ name: 'أ', hand: 1, trix: 1 }] },
      { id: 'bad3', date: '2026-12-19', players: [{ name: 'أ', hand: 1, trix: 1 }, { name: 'ا', hand: 2, trix: 2 }] },
      { date: '2026-12-18', players: [{ name: 'سالم', hand: '٤', trix: '' }, { name: 'خالد', hand: 1, trix: 2 }] }
    ]
  });
  const result = L.parseBackup(text);
  assert.equal(result.sessions.length, 2);
  assert.equal(result.skipped, 4);
  assert.equal(result.sessions[0].id, 'ok1');
  assert.deepEqual(result.sessions[0].players.map(p => [p.name, p.hand, p.trix]), [['محمد', 10, 5], ['علي', -2, 3]]);
  assert.ok(result.sessions[1].id.startsWith('s_'));
  assert.deepEqual(result.sessions[1].players.map(p => [p.name, p.hand, p.trix]), [['سالم', 4, 0], ['خالد', 1, 2]]);

  assert.throws(() => L.parseBackup('{oops'), /invalid-json/);
  assert.throws(() => L.parseBackup('{"hello":1}'), /invalid-format/);
  assert.throws(() => L.parseBackup('42'), /invalid-format/);
  assert.equal(L.parseBackup([{ id: 'x', date: '2026-12-19', players: [{ name: 'أ', hand: 1, trix: 1 }, { name: 'ب', hand: 1, trix: 1 }] }]).sessions.length, 1);
});

test('buildShareText includes players, breakdown, and winner', () => {
  const s = session('s1', '2026-12-19', [['محمد', 10, 5], ['علي', 8, 8], ['خالد', 2, 1]]);
  const text = L.buildShareText(s);
  assert.match(text, /شدّة — جلسة السبت، 19 ديسمبر 2026/);
  assert.match(text, /1\. علي — 16 نقطة \(هاند 8 \| تركس 8\)/);
  assert.match(text, /2\. محمد — 15 نقطة \(هاند 10 \| تركس 5\)/);
  assert.match(text, /3\. خالد — 3 نقطة \(هاند 2 \| تركس 1\)/);
  assert.match(text, /🏆 الفائز: علي \(16 نقطة\)/);
});

test('buildShareText mentions ties', () => {
  const s = session('s1', '2026-12-19', [['محمد', 10, 5], ['علي', 8, 7]]);
  assert.match(L.buildShareText(s), /🏆 تعادل في الصدارة: محمد، علي \(15 نقطة\)/);
});
