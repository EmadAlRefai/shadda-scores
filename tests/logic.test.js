'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const L = require('../js/logic.js');

function session(id, date, game, players, createdAt) {
  return {
    id,
    date,
    game,
    createdAt: createdAt || date + 'T12:00:00.000Z',
    players: players.map(([name, score], i) => ({ id: 'p' + i, name, score }))
  };
}

function legacySession(id, date, players, createdAt) {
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
  assert.deepEqual(L.parseScore(null), { ok: true, value: 0, empty: true });
  assert.deepEqual(L.parseScore('12'), { ok: true, value: 12, empty: false });
  assert.deepEqual(L.parseScore('+7'), { ok: true, value: 7, empty: false });
  assert.deepEqual(L.parseScore('-15'), { ok: true, value: -15, empty: false });
  assert.deepEqual(L.parseScore('−4'), { ok: true, value: -4, empty: false });
  assert.deepEqual(L.parseScore('١٢٣'), { ok: true, value: 123, empty: false });
  assert.deepEqual(L.parseScore('1,250'), { ok: true, value: 1250, empty: false });
  assert.equal(L.parseScore('12.5').ok, false);
  assert.equal(L.parseScore('abc').ok, false);
  assert.equal(L.parseScore('1000001').ok, false);
});

test('date helpers work with local keys and Sunday-based weeks', () => {
  assert.equal(L.isValidDateKey('2026-12-19'), true);
  assert.equal(L.isValidDateKey('2026-02-29'), false);
  assert.equal(L.isValidDateKey('2024-02-29'), true);
  assert.equal(L.addDaysKey('2026-12-31', 1), '2027-01-01');
  assert.equal(L.startOfWeekKey('2026-12-19'), '2026-12-13');
  assert.equal(L.formatFullDate('2026-12-19'), 'السبت، 19 ديسمبر 2026');
  assert.equal(L.relativeDayLabel('2026-12-18', '2026-12-19'), 'أمس');
});

test('getPeriodRange computes day, week and month windows', () => {
  const today = '2026-12-19';
  const day = L.getPeriodRange('day', '2026-12-19', today);
  assert.equal(day.start, '2026-12-19');
  assert.equal(day.isCurrent, true);
  const week = L.getPeriodRange('week', '2026-12-17', today);
  assert.equal(week.start, '2026-12-13');
  assert.equal(week.end, '2026-12-19');
  assert.equal(week.label, '13 – 19 ديسمبر 2026');
  const month = L.getPeriodRange('month', '2024-02-10', today);
  assert.equal(month.start, '2024-02-01');
  assert.equal(month.end, '2024-02-29');
  assert.equal(L.navigateAnchor('month', '2026-01-31', -1), '2025-12-01');
});

test('validateDraft requires a game, a valid date and at least two players', () => {
  const rows = [{ name: 'محمد', score: '20' }, { name: 'علي', score: '-5' }];
  const ok = L.validateDraft(rows, '2026-12-19', 'hand');
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.cleanedPlayers, [{ name: 'محمد', score: 20 }, { name: 'علي', score: -5 }]);

  const noGame = L.validateDraft(rows, '2026-12-19', null);
  assert.equal(noGame.ok, false);
  assert.equal(noGame.errors[0].field, 'game');

  const badGame = L.validateDraft(rows, '2026-12-19', 'poker');
  assert.equal(badGame.ok, false);

  const tooFew = L.validateDraft([{ name: 'محمد', score: '1' }], '2026-12-19', 'trix');
  assert.equal(tooFew.ok, false);
  assert.match(tooFew.errors[0].message, /لاعبين اثنين/);

  const badScore = L.validateDraft([{ name: 'محمد', score: 'x' }, { name: 'علي', score: '1' }], '2026-12-19', 'trix');
  assert.equal(badScore.ok, false);
  assert.equal(badScore.errors[0].field, 'score');

  const duplicate = L.validateDraft([{ name: 'أحمد', score: '1' }, { name: 'احمد', score: '2' }], '2026-12-19', 'hand');
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.errors[0].index, 1);
});

test('sessionSummary ranks players and shares ranks on ties', () => {
  const s = session('s1', '2026-12-19', 'hand', [['محمد', 25], ['علي', 25], ['خالد', 13], ['سالم', 13]]);
  assert.deepEqual(L.sessionSummary(s).map(p => [p.name, p.score, p.rank]), [
    ['محمد', 25, 1],
    ['علي', 25, 1],
    ['خالد', 13, 3],
    ['سالم', 13, 3]
  ]);
  assert.deepEqual(L.getSessionWinners(s).map(p => p.name), ['محمد', 'علي']);
  assert.equal(L.gameLabel('trix'), 'تركس');
});

test('aggregate combines hand and trix sessions per player', () => {
  const sessions = [
    session('h1', '2026-12-13', 'hand', [['أحمد', 10], ['علي', 5], ['خالد', 4]], '2026-12-13T10:00:00Z'),
    session('t1', '2026-12-13', 'trix', [['أحمد', 2], ['علي', 5], ['خالد', 4]], '2026-12-13T11:00:00Z'),
    session('h2', '2026-12-15', 'hand', [['احمد', 6], ['علي', 20], ['خالد', 2]], '2026-12-15T10:00:00Z'),
    session('t2', '2026-12-15', 'trix', [['احمد', 4], ['علي', 1], ['خالد', 2]], '2026-12-15T11:00:00Z')
  ];
  const byTotal = L.aggregate(sessions, 'total');
  assert.deepEqual(byTotal.map(r => [r.name, r.hand, r.trix, r.total, r.sessions, r.wins, r.handSessions, r.trixSessions, r.rank]), [
    ['علي', 25, 6, 31, 4, 2, 2, 2, 1],
    ['احمد', 16, 6, 22, 4, 2, 2, 2, 2],
    ['خالد', 6, 6, 12, 4, 0, 2, 2, 3]
  ]);
  const byWins = L.aggregate(sessions, 'wins');
  assert.deepEqual(byWins.map(r => [r.name, r.wins, r.rank]), [
    ['علي', 2, 1],
    ['احمد', 2, 1],
    ['خالد', 0, 3]
  ]);
});

test('aggregate returns empty list for no sessions', () => {
  assert.deepEqual(L.aggregate([], 'total'), []);
});

test('getRoster orders frequent players first and keeps latest spelling', () => {
  const sessions = [
    session('s1', '2026-12-18', 'hand', [['أحمد', 1], ['علي', 1]], '2026-12-18T10:00:00Z'),
    session('s2', '2026-12-19', 'trix', [['احمد', 2], ['سالم', 1]], '2026-12-19T10:00:00Z')
  ];
  const roster = L.getRoster(sessions);
  assert.equal(roster[0].name, 'احمد');
  assert.equal(roster[0].count, 2);
});

test('filterSessions filters by period and player name', () => {
  const today = '2026-12-19';
  const sessions = [
    session('s1', '2026-11-30', 'hand', [['محمد', 1]], '2026-11-30T10:00:00Z'),
    session('s2', '2026-12-13', 'trix', [['علي', 3]], '2026-12-13T10:00:00Z'),
    session('s3', '2026-12-19', 'hand', [['محمد', 5], ['سالم', 1]], '2026-12-19T10:00:00Z')
  ];
  assert.deepEqual(L.filterSessions(sessions, { period: 'all', today }).map(s => s.id), ['s3', 's2', 's1']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'day', today }).map(s => s.id), ['s3']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'week', today }).map(s => s.id), ['s3', 's2']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'month', today }).map(s => s.id), ['s3', 's2']);
  assert.deepEqual(L.filterSessions(sessions, { period: 'all', today, query: 'محمد' }).map(s => s.id), ['s3', 's1']);
});

test('migrateSession splits legacy hand/trix sessions', () => {
  const legacy = legacySession('old1', '2026-12-10', [['محمد', 10, 2], ['علي', 5, 8]]);
  const migrated = L.migrateSession(legacy);
  assert.equal(migrated.length, 2);
  const hand = migrated.find(s => s.game === 'hand');
  const trix = migrated.find(s => s.game === 'trix');
  assert.deepEqual(hand.players.map(p => [p.name, p.score]), [['محمد', 10], ['علي', 5]]);
  assert.deepEqual(trix.players.map(p => [p.name, p.score]), [['محمد', 2], ['علي', 8]]);
  assert.equal(hand.id, 'old1');
  assert.equal(trix.id, 'old1-trix');

  const trixOnly = L.migrateSession(legacySession('old2', '2026-12-10', [['محمد', 0, 5], ['علي', 0, 2]]));
  assert.deepEqual(trixOnly.map(s => s.game), ['trix']);

  const handOnly = L.migrateSession(legacySession('old3', '2026-12-10', [['محمد', 5, 0], ['علي', 2, 0]]));
  assert.deepEqual(handOnly.map(s => s.game), ['hand']);

  const allZero = L.migrateSession(legacySession('old4', '2026-12-10', [['محمد', 0, 0], ['علي', 0, 0]]));
  assert.deepEqual(allZero.map(s => s.game), ['hand']);

  const v2 = session('new1', '2026-12-10', 'trix', [['محمد', 3], ['علي', 4]]);
  const passthrough = L.migrateSession(v2);
  assert.equal(passthrough.length, 1);
  assert.equal(passthrough[0].game, 'trix');
  assert.deepEqual(passthrough[0].players.map(p => p.score), [3, 4]);

  assert.deepEqual(L.migrateSession({ date: 'bad', players: [] }), []);
});

test('parseBackup accepts v1 and v2 backups and skips bad entries', () => {
  const mixed = JSON.stringify({
    app: 'shadda-scores',
    sessions: [
      { id: 'v1s', date: '2026-12-01', players: [{ name: 'محمد', hand: 10, trix: 5 }, { name: 'علي', hand: -2, trix: 3 }] },
      { id: 'v2s', date: '2026-12-02', game: 'trix', players: [{ name: 'سالم', score: 4 }, { name: 'خالد', score: 1 }] },
      { id: 'bad1', date: '2026-13-40', players: [{ name: 'أ', score: 1 }, { name: 'ب', score: 1 }] },
      { id: 'bad2', date: '2026-12-03', players: [{ name: 'أ', score: 1 }] },
      { id: 'bad3', date: '2026-12-03', players: [{ name: 'أ', score: 1 }, { name: 'ا', score: 2 }] },
      { id: 'v2s', date: '2026-12-04', game: 'hand', players: [{ name: 'مكرر', score: 1 }, { name: 'علي', score: 2 }] }
    ]
  });
  const result = L.parseBackup(mixed);
  // v1s -> hand + trix, v2s -> 1 session; duplicate v2s and three bad entries skipped.
  assert.equal(result.sessions.length, 3);
  assert.equal(result.skipped, 4);
  assert.deepEqual(result.sessions.map(s => s.game).sort(), ['hand', 'trix', 'trix']);

  assert.throws(() => L.parseBackup('{oops'), /invalid-json/);
  assert.throws(() => L.parseBackup('{"hello":1}'), /invalid-format/);
  assert.equal(L.parseBackup([session('x', '2026-12-19', 'hand', [['أ', 1], ['ب', 1]])]).sessions.length, 1);
});

test('buildShareText includes game, players and winner', () => {
  const s = session('s1', '2026-12-19', 'trix', [['محمد', 5], ['علي', 16], ['خالد', 3]]);
  const text = L.buildShareText(s);
  assert.match(text, /جلسة تركس · السبت، 19 ديسمبر 2026/);
  assert.match(text, /1\. علي — 16 نقطة/);
  assert.match(text, /🏆 الفائز: علي \(16 نقطة\)/);

  const tied = session('s2', '2026-12-19', 'hand', [['محمد', 15], ['علي', 15]]);
  assert.match(L.buildShareText(tied), /🏆 تعادل في الصدارة: محمد، علي \(15 نقطة\)/);
});

test('sha256 matches Node crypto for ASCII and Arabic', () => {
  const samples = ['', 'abc', 'السلام عليكم', 'شدّة 123 🃏', 'x'.repeat(200)];
  for (const sample of samples) {
    const expected = crypto.createHash('sha256').update(sample, 'utf8').digest('hex');
    assert.equal(L.sha256Hex(sample), expected, `sha256 mismatch for ${JSON.stringify(sample)}`);
  }
});

test('password records verify correctly and reject wrong passwords', () => {
  const record = L.makePasswordRecord('secret123', 'fixed-salt', 200);
  assert.equal(record.algo, 'sha256-iter');
  assert.equal(record.hash.length, 64);
  assert.equal(L.verifyPasswordRecord('secret123', record), true);
  assert.equal(L.verifyPasswordRecord('secret124', record), false);
  assert.equal(L.verifyPasswordRecord('secret123', { salt: 'x', hash: 'nope' }), false);

  const a = L.makePasswordRecord('same-password');
  const b = L.makePasswordRecord('same-password');
  assert.notEqual(a.hash, b.hash, 'random salts must produce different hashes');
  assert.equal(L.verifyPasswordRecord('same-password', a), true);
});

test('roles and permissions', () => {
  assert.equal(L.can('admin', 'manage-users'), true);
  assert.equal(L.can('editor', 'manage-users'), false);
  assert.equal(L.can('editor', 'edit-sessions'), true);
  assert.equal(L.can('viewer', 'edit-sessions'), false);
  assert.equal(L.can('viewer', 'view'), true);
  assert.equal(L.can('unknown', 'view'), false);
  assert.equal(L.roleLabel('admin'), 'مدير');
  assert.equal(L.roleLabel('editor'), 'مشرف');
  assert.equal(L.roleLabel('viewer'), 'مشاهد');
});

test('username and password validation', () => {
  assert.equal(L.validateUsername('Emad', []), null);
  assert.match(L.validateUsername('E', []), /قصير/);
  assert.match(L.validateUsername('emad', ['Emad']), /مستخدم بالفعل/);
  assert.equal(L.validateUsername('اسم عربي', ['emad']), null);
  assert.equal(L.validatePassword('secret123'), null);
  assert.equal(L.validatePassword('secret123', 'secret123'), null);
  assert.match(L.validatePassword('123'), /قصيرة/);
  assert.match(L.validatePassword('secret123', 'other'), /غير متطابقتين/);
});
