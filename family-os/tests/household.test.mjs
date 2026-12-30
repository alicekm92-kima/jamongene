import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { openDb } from '../server/db/index.mjs';
import { createApp } from '../server/server.mjs';
import { createLlm } from '../server/core/llm.mjs';
import { addChore, addFamilyNote, choresNow, doneChore, endMed, familyNotes, medsToday, removeChore, setDose, setFamilyNote, startMed, updateChore, updateMed } from '../server/home/household.mjs';
import { digestDocs, loadDigest, runDigest } from '../server/home/digest.mjs';
import { buildNotes, calendarNotes, suppliesFor } from '../server/home/notes.mjs';
import { homeSnapshot, kidsMenuDay } from '../server/home/home.mjs';

function seed(db) {
  db.prepare("INSERT INTO kids (id, name, center_id, allergies, menu_alert) VALUES (1, '김진솔', 9, '[\"fish\"]', 1), (2, '김진휘', 9, '[\"crustacean\"]', 0)").run();
  db.prepare("INSERT INTO menu_months (id, center_id, month, notice_id, notice_title, image_sha256, image_file) VALUES (1, 9, '2026-12', 1, 't', 'x', 'f')").run();
  const day = db.prepare('INSERT INTO menu_days (month_id, date, closed) VALUES (1, ?, 0)');
  const item = db.prepare('INSERT INTO menu_items (month_id, date, slot, position, name) VALUES (1, ?, ?, ?, ?)');
  for (const d of ['2026-12-30', '2026-12-31']) day.run(d);
  item.run('2026-12-31', 'lunch', 0, '어묵국');
  item.run('2026-12-31', 'morning_snack', 0, '멸치죽');
  item.run('2026-12-30', 'lunch', 0, '쇠고기콩나물밥');
  const mark = db.prepare("INSERT INTO menu_marks (item_id, child_id, auto_verdict) VALUES (?, 1, 'contains')");
  for (const n of ['어묵국', '멸치죽']) mark.run(db.prepare('SELECT id FROM menu_items WHERE name = ?').get(n).id);
}

test('chores: repeating ones by cycle (days since, days left), one-off to-dos disappear when ticked', () => {
  const db = openDb();
  const start = choresNow(db, '2026-12-30');
  assert.deepEqual(start.repeat.map(c => [c.title, c.interval_days, c.state]).slice(0, 2), [['침구 세탁', 14, 'new'], ['고양이 화장실 전체 모래 교체', 21, 'new']]);
  assert.deepEqual(start.once, []);
  const bed = start.repeat.find(c => c.title === '침구 세탁');

  doneChore(db, bed.id, { day: '2026-12-20' });
  let c = choresNow(db, '2026-12-30').repeat.find(x => x.id === bed.id);
  assert.deepEqual([c.since, c.left, c.state], [10, 4, 'ok'], '10 days ago, 4 days left');
  assert.equal(choresNow(db, '2027-01-02').repeat.find(x => x.id === bed.id).state, 'soon');
  c = choresNow(db, '2027-01-06').repeat.find(x => x.id === bed.id);
  assert.deepEqual([c.left, c.state], [-3, 'over']);
  assert.equal(choresNow(db, '2027-01-06').repeat[0].id, bed.id, 'overdue first');

  doneChore(db, bed.id, { day: '2026-12-30' });
  c = choresNow(db, '2026-12-30').repeat.find(x => x.id === bed.id);
  assert.deepEqual([c.since, c.left, c.done_today], [0, 14, true], 'a new cycle starts today');
  doneChore(db, bed.id, { day: '2026-12-30', undo: true });
  assert.equal(choresNow(db, '2026-12-30').repeat.find(x => x.id === bed.id).last_done_on, '2026-12-20', 'undo goes back to the time before');

  updateChore(db, bed.id, { interval_days: 10, last_done_on: '2026-12-25' });
  c = choresNow(db, '2026-12-30').repeat.find(x => x.id === bed.id);
  assert.deepEqual([c.interval_days, c.left], [10, 5]);
  assert.throws(() => updateChore(db, bed.id, { interval_days: 0 }), { status: 400 });

  const todo = addChore(db, { title: ' 전구 갈기 ' });
  assert.deepEqual(choresNow(db, '2026-12-30').once, [{ id: todo.id, title: '전구 갈기' }]);
  doneChore(db, todo.id, { day: '2026-12-30' });
  assert.deepEqual(choresNow(db, '2026-12-30').once, [], 'ticked to-dos disappear');
  doneChore(db, todo.id, { day: '2026-12-30', undo: true });
  assert.equal(choresNow(db, '2026-12-30').once.length, 1, 'undo brings it back');

  const r = addChore(db, { title: '에어컨 필터', kind: 'repeat', interval_days: 30, last_done_on: '2026-12-01' });
  assert.equal(choresNow(db, '2026-12-30').repeat.find(x => x.id === r.id).left, 1);
  removeChore(db, r.id);
  assert.ok(!choresNow(db, '2026-12-30').repeat.some(x => x.id === r.id));
  assert.throws(() => addChore(db, { title: 'x', kind: 'repeat' }), { status: 400 });
  assert.throws(() => addChore(db, { title: '', kind: 'once' }), { status: 400 });
});

test('medicine: 투약중 on, doses per day, settings, off', () => {
  const db = openDb();
  seed(db);
  assert.deepEqual(medsToday(db, '2026-12-30').map(k => [k.child, k.med]), [['진솔', null], ['진휘', null]]);
  const m = startMed(db, { child_id: 1 }, '2026-12-30');
  assert.deepEqual([m.name, m.slots, m.daycare], ['약', ['morning', 'lunch', 'evening'], true]);
  assert.throws(() => startMed(db, { child_id: 1 }, '2026-12-30'), { status: 409 });
  setDose(db, m.id, { date: '2026-12-30', slot: 'morning', done: true }, 1);
  assert.ok(medsToday(db, '2026-12-30')[0].med.done.morning);
  assert.deepEqual(medsToday(db, '2026-12-31')[0].med.done, {}, 'a new day starts unticked');
  setDose(db, m.id, { date: '2026-12-30', slot: 'morning', done: false });
  assert.deepEqual(medsToday(db, '2026-12-30')[0].med.done, {});
  const u = updateMed(db, m.id, { name: '해열제', slots: ['evening', 'morning'], daycare: false }, '2026-12-30');
  assert.deepEqual([u.name, u.slots, u.daycare], ['해열제', ['morning', 'evening'], false]);
  assert.throws(() => updateMed(db, m.id, { slots: [] }, '2026-12-30'), { status: 400 });
  endMed(db, m.id, '2026-12-31');
  assert.equal(medsToday(db, '2026-12-31')[0].med, null);
});

test('전달사항: daycare medicine, late doses, supplies, lunch flags only, weather, teacher requests', () => {
  const db = openDb();
  seed(db);
  const m = startMed(db, { child_id: 1, name: '감기약' }, '2026-12-30');
  const digest = {
    supplies: [{ child: '진솔', item: '여벌 내복 1벌', date: '2026-12-31', source_date: '2026-12-30' },
      { child: '공통', item: '개인 컵', date: null, source_date: '2026-12-30' },
      { child: '진휘', item: '지난 준비물', date: '2026-12-20', source_date: '2026-12-19' }],
    requests: [{ child: '진솔', text: '투약의뢰서 작성 부탁드려요', date: null, source_date: '2026-12-30' }],
  };
  const bed = choresNow(db, '2026-12-30').repeat.find(c => c.title === '침구 세탁');
  doneChore(db, bed.id, { day: '2026-12-13' });
  const args = { today: '2026-12-30', hour: 21, prepDay: '2026-12-31', weather: { pop: 70, pm10: 30, pm25: 10 },
    meds: medsToday(db, '2026-12-30'), digest, menuKids: kidsMenuDay(db, '2026-12-31'), chores: choresNow(db, '2026-12-30') };
  const notes = buildNotes(db, args);
  const texts = notes.map(n => n.text);
  assert.ok(texts.includes('진솔 어린이집 약 챙기기 (감기약 · 점심) · 투약의뢰서'));
  assert.ok(texts.includes('진솔 아침·저녁 약 체크 안 됨'), 'lunch at daycare is not counted as missed at home');
  assert.ok(texts.includes('준비물: 진솔 여벌 내복 1벌, 개인 컵'), 'old supplies dropped');
  assert.ok(texts.includes('내일 진솔 점심 확인: 어묵국'), 'snack flag ignored');
  assert.ok(texts.includes('내일 비 70% · 우산 챙기기'));
  assert.ok(texts.includes('선생님: 진솔 투약의뢰서 작성 부탁드려요'));
  assert.ok(texts.includes('집안일: 침구 세탁 3일 지남'), 'overdue chores; never-recorded ones are not nagged');
  assert.ok(!texts.some(t => t.includes('진휘')), '진휘 has no alerts on');
  const pack = notes.find(n => n.text.startsWith('진솔 어린이집 약'));
  assert.equal(pack.level, 'alert');
  assert.ok(pack.key);

  // Ticking supplies and the packed medicine
  const sup = suppliesFor(db, digest, args);
  assert.equal(sup.length, 2);
  db.prepare('INSERT INTO home_checks (key, done_at) VALUES (?, 1), (?, 1), (?, 1)').run(sup[0].key, sup[1].key, pack.key);
  setDose(db, m.id, { date: '2026-12-30', slot: 'morning', done: true });
  setDose(db, m.id, { date: '2026-12-30', slot: 'evening', done: true });
  const after = buildNotes(db, { ...args, meds: medsToday(db, '2026-12-30') });
  assert.ok(!after.some(n => n.text.startsWith('준비물')), 'all packed');
  assert.ok(after.find(n => n.key === pack.key).done);
  assert.ok(!after.some(n => n.text.includes('체크 안 됨')));

  // Not a daycare day (Saturday 1/2): no "pack the medicine"
  const sat = buildNotes(db, { ...args, today: '2027-01-01', hour: 16, prepDay: '2027-01-02', meds: medsToday(db, '2027-01-01'), menuKids: [] });
  assert.ok(!sat.some(n => n.text.includes('어린이집 약')));
});

const fakeKidsnote = reports => ({
  reports: async id => reports.filter(r => r.child === id),
  notices: async () => [{ created: '2026-12-29T09:00:00', title: '<겨울 준비물 안내>', content: '다음 주 월요일 여벌 내복을 보내 주세요.' },
    { created: '2026-11-01T09:00:00', title: '오래된 공지', content: '...' }],
});

test('전달사항 from the parents\' calendars: only 회식·튼튼영어·짐보리, today (not yet over) and tomorrow', () => {
  const at = (day, hm) => Date.parse(`${day}T${hm}:00+09:00`);
  const ev = (title, day, s, e, who = '아빠') => ({ title, who, all_day: false, start: at(day, s), end: at(day, e), start_day: day });
  const agenda = { calendars: [{ name: '아빠', ok: true }, { name: '엄마', ok: false, error: 'HTTP 404' }], events: [
    ev('팀 회식', '2026-12-30', '19:00', '22:00'),
    ev('진솔 튼튼영어', '2026-12-30', '10:00', '10:40', '엄마'),          // already over
    ev('치과', '2026-12-31', '09:00', '10:00'),                          // no keyword
    ev('진휘 짐보리', '2026-12-31', '10:30', '11:20', '엄마'),
    { title: '짐보리 휴강', who: '엄마', all_day: true, start_day: '2026-12-31' },
    ev('송년 회식', '2027-01-02', '19:00', '22:00'),                     // too far
  ] };
  const lines = calendarNotes(agenda, { today: '2026-12-30', now: at('2026-12-30', '13:00') }).map(n => n.text);
  assert.deepEqual(lines, ['오늘 19:00 아빠 · 팀 회식', '내일 엄마 · 짐보리 휴강', '내일 10:30 엄마 · 진휘 짐보리', '엄마 일정을 못 읽었어요 (회식·수업 확인 불가)']);
  assert.deepEqual(calendarNotes(null, { today: '2026-12-30', now: 0 }), [], 'no calendars set up: nothing');
  assert.deepEqual(calendarNotes(agenda, { today: '2026-12-30', now: at('2026-12-30', '13:00'), keywords: ['치과'] }).map(n => n.text).slice(0, 1), ['내일 09:00 아빠 · 치과']);
});

test("parents' notes: add, tick (struck through that day), remove", () => {
  const db = openDb();
  const day = Date.parse('2026-12-30T00:00:00+09:00');
  const a = addFamilyNote(db, { text: ' 오늘 하원 할머니 ' }, day + 1000);
  addFamilyNote(db, { text: '택배 받기' }, day + 2000);
  assert.deepEqual(familyNotes(db, day).map(n => n.text), ['오늘 하원 할머니', '택배 받기']);
  setFamilyNote(db, a.id, { done: true }, day + 3000);
  assert.ok(familyNotes(db, day)[0].done_at, 'ticked notes stay the same day');
  assert.deepEqual(familyNotes(db, day + 86400_000).map(n => n.text), ['택배 받기'], 'and are gone the next day');
  setFamilyNote(db, a.id, { done: false });
  setFamilyNote(db, a.id, { removed: true });
  assert.deepEqual(familyNotes(db, day).map(n => n.text), ['택배 받기']);
  assert.throws(() => addFamilyNote(db, { text: '  ' }), { status: 400 });
  assert.throws(() => setFamilyNote(db, a.id, { done: true }), { status: 404 });
});

test('알림장 digest: reads recent notes and notices, asks once, keeps the last result on failure', async () => {
  const db = openDb();
  seed(db);
  const reports = [
    { id: 11, child: 1, date_written: '2026-12-30', is_sent_from_center: true, content: '오늘은 눈놀이를 했어요.\n내일 장갑 보내 주세요.' },
    { id: 12, child: 2, date_written: '2026-12-30', is_sent_from_center: true, content: '진휘가 블록놀이를 했어요.' },
    { id: 13, child: 1, date_written: '2026-12-01', is_sent_from_center: true, content: '오래된 알림장' },
  ];
  const asked = [];
  const runner = async ({ prompt }) => {
    asked.push(prompt);
    return { output: { supplies: [{ child: '진솔', item: '장갑', date: '2026-12-31', source_date: '2026-12-30' }], requests: [] }, model: 'test' };
  };
  const llm = createLlm(db, { runner, enabled: true });
  const now = Date.parse('2026-12-30T10:00:00Z');   // 19:00 in Seoul
  const v = await runDigest(db, { llm, kidsnote: fakeKidsnote(reports), now });
  assert.equal(v.ok, true);
  assert.equal(v.docs, 3, 'two recent notes and one recent notice');
  assert.match(asked[0], /\[2026-12-30 · 진솔 · 알림장\]/);
  assert.match(asked[0], /겨울 준비물 안내/);
  assert.doesNotMatch(asked[0], /오래된/);
  assert.deepEqual(loadDigest(db).supplies[0].item, '장갑');
  await runDigest(db, { llm, kidsnote: fakeKidsnote(reports), now });
  assert.equal(asked.length, 1, 'same notes: answered from the cache');

  const broken = { reports: async () => { throw new Error('키즈노트 로그인이 만료됐어요.'); }, notices: async () => [] };
  const failed = await runDigest(db, { llm, kidsnote: broken, now });
  assert.equal(failed.ok, false);
  assert.equal(failed.supplies[0].item, '장갑', 'the last result stays on screen');

  db.prepare("UPDATE system_settings SET value = 'not json' WHERE key = 'home.digest'").run();
  assert.equal(loadDigest(db), null, 'an unreadable stored digest is ignored, not thrown');
  const again = await runDigest(db, { llm, kidsnote: fakeKidsnote(reports), now });
  assert.equal(again.ok, true);

  const docs = digestDocs(db, '2026-12-30', []);
  assert.deepEqual(docs.names, ['진솔', '진휘']);
});

test('home snapshot and HTTP: notes, meds, chores, checks', async t => {
  const db = openDb();
  seed(db);
  const snap = await homeSnapshot({ db, now: Date.parse('2026-12-30T12:00:00Z') });   // 21:00 Seoul
  assert.equal(snap.prep_day, '2026-12-31');
  assert.ok(Array.isArray(snap.notes) && Array.isArray(snap.supplies) && snap.meds.length === 2 && snap.chores.repeat.length === 4);
  assert.deepEqual(snap.family_notes, []);

  const server = createServer(createApp({ db, llm: null })).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const med = (await call('POST', '/api/meds', { child_id: 2 })).body;
  assert.equal((await call('PUT', `/api/meds/${med.id}/dose`, { date: '2026-12-30', slot: 'lunch', done: true })).status, 200);
  assert.equal((await call('PUT', `/api/meds/${med.id}/dose`, { date: 'x', slot: 'lunch', done: true })).status, 400);
  assert.equal((await call('POST', `/api/meds/${med.id}/end`)).status, 200);
  const chore = (await call('POST', '/api/chores', { title: '창틀 닦기', kind: 'repeat', interval_days: 7 })).body;
  assert.equal((await call('POST', `/api/chores/${chore.id}/done`, {})).status, 200);
  assert.equal((await call('PATCH', `/api/chores/${chore.id}`, { interval_days: 10 })).status, 200);
  assert.equal((await call('POST', `/api/chores/${chore.id}/done`, { undo: true })).status, 200);
  assert.equal((await call('PUT', '/api/home/checks', { key: 'supply:진솔:장갑:2026-12-31', done: true })).status, 200);
  const note = (await call('POST', '/api/home/notes', { text: '오늘 하원 할머니' })).body;
  assert.equal((await call('PATCH', `/api/home/notes/${note.id}`, { done: true })).status, 200);
  assert.equal((await call('POST', '/api/home/notes', { text: '' })).status, 400);
  assert.equal((await call('POST', '/api/home/digest/refresh')).status, 503, 'no Kidsnote in tests');
});

test('chores: weekday ones stay on their day (매주 일요일, 격주 일요일)', () => {
  const db = openDb();
  // 2026-12-30 is a Wednesday; the first Sunday after is 2027-01-03.
  const sun = addChore(db, { title: '로봇청소기 관리', kind: 'repeat', weekday: 0 }, Date.now(), '2026-12-30');
  const mop = addChore(db, { title: '물걸레청소기 관리', kind: 'repeat', weekday: 0, every_weeks: 2 }, Date.now(), '2026-12-30');
  const get = (id, day) => choresNow(db, day).repeat.find(x => x.id === id);
  let c = get(sun.id, '2026-12-30');
  assert.deepEqual([c.left, c.state, c.interval_days, c.weekday], [4, 'ok', 7, 0], 'due Sunday even with no record');
  assert.equal(get(sun.id, '2027-01-03').left, 0);
  assert.deepEqual([get(sun.id, '2027-01-05').left, get(sun.id, '2027-01-05').state], [-2, 'over'], 'Tuesday after a missed Sunday');
  // done late on Monday: the next one is still Sunday, not Monday + 7
  doneChore(db, sun.id, { day: '2027-01-04' });
  assert.equal(get(sun.id, '2027-01-04').left, 6, 'next Sunday 01-10');
  assert.equal(get(sun.id, '2027-01-08').left, 2);
  // done early on Saturday counts for Sunday
  doneChore(db, sun.id, { day: '2027-01-09' });
  assert.equal(get(sun.id, '2027-01-10').left, 7, 'Sunday 01-10 is covered, next 01-17');
  // 격주: 01-03, then 01-17 (not 01-10)
  assert.equal(get(mop.id, '2026-12-30').left, 4);
  doneChore(db, mop.id, { day: '2027-01-03' });
  assert.equal(get(mop.id, '2027-01-03').left, 14);
  assert.equal(get(mop.id, '2027-01-10').left, 7, 'skips the in-between Sunday');
  // switch a weekday chore back to plain "every N days"
  updateChore(db, sun.id, { weekday: null, interval_days: 10 }, '2027-01-10');
  c = get(sun.id, '2027-01-10');
  assert.deepEqual([c.weekday, c.interval_days, c.left], [null, 10, 9]);
  assert.throws(() => updateChore(db, sun.id, { weekday: 7 }), { status: 400 });
  assert.throws(() => addChore(db, { title: 'x', kind: 'repeat', weekday: 0, every_weeks: 3 }), { status: 400 });
});
