import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/index.mjs';
import { textWidth } from '../server/esl/closet.mjs';
import { doorPayload, KIDS_OUTFIT, kidsOutfitFor, kidsPayload, menuModel, prepPayload, SCREEN_SIZE, upcomingRows } from '../server/esl/screens.mjs';
import { buildScreen, createEslScreens, runScreen, upcomingDaycareDays } from '../server/esl/screens_job.mjs';
import { assertEslTarget } from '../server/esl/target.mjs';

const weather = (over = {}) => ({
  day: '2026-12-17', code: 0, max: 4, min: -7, pop: 10, codes: [0], pm10: 40, pm25: 20,
  at: h => ({ temp: h === 8 ? -5 : 2, feels: h === 8 ? -9 : -1, code: 0 }), ...over,
});
const jinsol = { id: 1, name: '진솔', allergy: '생선' };
const menuDay = items => [{ child_id: 1, child: '진솔', closed: false, unreadable: null, warning: null, items }];
const food = {
  today: '2026-12-17',
  ready: [
    { lot_id: 1, name: '소고기뭇국', qty: 3, unit: '회분', location: '냉동' },
    { lot_id: 2, name: '감자국', qty: 1, unit: '회분', location: '냉장' },
    { lot_id: 3, name: '흰죽', qty: 4, unit: '회분', location: '냉동' },
    { lot_id: 4, name: '시금치나물', qty: 2, unit: '회분', location: '냉장' },
    { lot_id: 5, name: '아기 치즈', qty: 12, unit: '장', location: '냉장' },
  ],
  cook: [
    { lot_id: 6, name: '구이용 소고기', qty: 2, unit: '회분', location: '냉장' },
    { lot_id: 7, name: '닭고기 완자', qty: 6, unit: '개', location: '냉동' },
    { lot_id: 8, name: '떡갈비', qty: 4, unit: '개', location: '냉동' },
  ],
  eat_first: [2],
};

function assertFits(payload) {
  for (const e of payload) {
    if (e.type === 'text') {
      const w = textWidth(e.value, e.size);
      const left = e.anchor === 'rt' ? e.x - w : e.x;
      assert.ok(left >= 0 && left + w <= SCREEN_SIZE.width + 0.5, `"${e.value}" fits horizontally (${left}..${left + w})`);
      assert.ok(e.y >= 0 && e.y + e.size <= SCREEN_SIZE.height, `"${e.value}" fits vertically (y ${e.y}, size ${e.size})`);
    }
    if (e.type === 'rectangle' || e.type === 'line') {
      assert.ok(e.x_end <= SCREEN_SIZE.width && e.y_end <= SCREEN_SIZE.height, `${e.type} inside the label`);
    }
  }
  assert.match(payload.at(-1).value, /^갱신 /, 'update time is last (excluded from the change hash)');
}

test('menu model: flagged, no flag is not "safe", missing menu is a check, weekend is off', () => {
  const flagged = menuModel({ day: '2026-12-17', alertKids: [jinsol], kidsFood: food,
    menuKids: menuDay([{ slot: 'lunch', slot_label: '점심', name: '동태국', verdict: 'contains' }, { slot: 'lunch', slot_label: '점심', name: '밥', verdict: null }]) });
  assert.equal(flagged.status, 'flagged');
  assert.equal(flagged.kids[0].soup, true);
  assert.deepEqual(flagged.alt, { name: '감자국', how: '데우기', location: '냉장' }, 'a fridge soup beats a frozen one');

  const none = menuModel({ day: '2026-12-17', alertKids: [jinsol], kidsFood: food, menuKids: menuDay([{ slot: 'lunch', slot_label: '점심', name: '밥', verdict: null }]) });
  assert.equal(none.status, 'none');
  const noneRows = upcomingRows({ alertKids: [jinsol], kidsFood: food, days: [{ day: '2026-12-17', menuKids: menuDay([{ slot: 'lunch', slot_label: '점심', name: '밥', verdict: null }]) }] });
  assert.equal(noneRows[0].status, 'none');
  assert.doesNotMatch(JSON.stringify(prepPayload({ day: '2026-12-17', weather: weather(), rows: noneRows }, '21:00')), /안전|괜찮/);

  assert.equal(menuModel({ day: '2026-12-17', alertKids: [jinsol], kidsFood: food, menuKids: [] }).status, 'unknown');
  assert.equal(menuModel({ day: '2026-12-20', alertKids: [jinsol], kidsFood: food, menuKids: [] }).status, 'off', 'Sunday');
  assert.equal(menuModel({ day: '2026-12-19', alertKids: [jinsol], kidsFood: food, menuKids: [] }).status, 'unknown', 'Saturday care has menus: never assume off');
  assert.equal(menuModel({ day: '2026-12-19', alertKids: [jinsol], kidsFood: food, menuKids: [], open: false }).status, 'off');
});

test('the three 4.2" screens fit 400×300 with long content', () => {
  const longMenu = menuModel({ day: '2026-12-17', alertKids: [jinsol], kidsFood: food, menuKids: menuDay([
    { slot: 'lunch', slot_label: '점심', name: '고등어무조림과 동태살미역국', verdict: 'contains' },
    { slot: 'afternoon_snack', slot_label: '오후간식', name: '어묵꼬치와 보리차', verdict: 'possible' }]) });
  const wet = weather({ pop: 80, codes: [61], pm10: 120, pm25: 60 });
  const longItems = [{ slot: 'lunch', slot_label: '점심', name: '고등어무조림과 동태살미역국', verdict: 'contains' },
    { slot: 'lunch', slot_label: '점심', name: '현미밥', verdict: null }, { slot: 'lunch', slot_label: '점심', name: '시금치나물무침', verdict: null },
    { slot: 'afternoon_snack', slot_label: '오후간식', name: '어묵꼬치와 보리차', verdict: 'possible' }];
  const longRows = upcomingRows({ alertKids: [jinsol], kidsFood: food, days: [
    { day: '2026-12-17', menuKids: menuDay(longItems), events: [{ kind: 'event', title: '산타행사 부모참여 케이크 만들기' }] },
    { day: '2026-12-18', menuKids: menuDay(longItems.map(i => ({ ...i, verdict: null }))) },
    { day: '2026-12-19', menuKids: [], noSheet: true }] });
  for (const p of [
    prepPayload({ day: '2026-12-17', weather: wet, rows: longRows, birthday: { date: '2027-01-08' } }, '21:00'),
    prepPayload({ day: '2026-12-17', weather: wet, rows: longRows.map(r => ({ ...r, birthday: true })) }, '21:00'),
    prepPayload({ day: '2026-12-20', weather: null, rows: [], birthdayKnown: false }, '12:00'),
    doorPayload({ day: '2026-12-17', today: '2026-12-17', weather: wet, menu: longMenu, birthday: true }, '07:30'),
    doorPayload({ day: '2026-12-17', today: '2026-12-17', weather: wet, menu: longMenu }, '07:30'),
    doorPayload({ day: '2026-12-18', today: '2026-12-17', weather: weather(), menu: { status: 'unknown', kids: [jinsol].map(k => ({ child: k.name })), text: '식단표 없음' } }, '20:00'),
    kidsPayload(food, '18:42'),
    kidsPayload({ ...food, ready: [...food.ready, ...food.ready.map(i => ({ ...i, lot_id: i.lot_id + 10, name: i.name + '(두번째 통)' }))] }, '18:42'),
    kidsPayload({ today: '2026-12-17', ready: [], cook: [], eat_first: [] }, '00:05'),
  ]) assertFits(p);

  const door = JSON.stringify(doorPayload({ day: '2026-12-17', today: '2026-12-17', weather: wet, menu: longMenu }, '07:30'));
  assert.match(door, /진솔 국 챙겨!/);
  assert.match(door, /우산 챙기기 80%/);
  assert.match(door, /미세먼지 나쁨 · 마스크/);
  const kids = kidsPayload(food, '18:42');
  assert.equal(kids.find(e => e.value === '감자국').color, 'red', 'eat-first item stands out');
  assert.ok(kids.some(e => /먼저 먹기/.test(e.value ?? '')));
});

test('kids outfit table: kids items, warmer than adults, every line fits both screens', () => {
  assert.equal(kidsOutfitFor(-12), '내복 · 롱패딩 · 모자 · 장갑 · 목도리');
  assert.equal(kidsOutfitFor(-9), '내복 · 롱패딩 · 모자 · 장갑');
  assert.equal(kidsOutfitFor(3), '내복 · 패딩');
  assert.equal(kidsOutfitFor(30), '반팔 · 반바지 · 햇빛 모자');
  const menu = { status: 'off', text: '어린이집 쉬는 날' };
  for (const feels of [...KIDS_OUTFIT.map(([t]) => t), 30]) {
    const w = weather({ max: feels + 12, min: feels, at: () => ({ temp: feels, feels }) });
    assertFits(prepPayload({ day: '2026-12-19', weather: w, rows: [] }, '21:00'));
    assertFits(doorPayload({ day: '2026-12-19', today: '2026-12-19', weather: w, menu }, '07:30'));
  }
  const spring = JSON.stringify(prepPayload({ day: '2026-04-11', weather: weather({ max: 21, min: 8, at: () => ({ temp: 10, feels: 10 }) }), rows: [] }, '21:00'));
  assert.match(spring, /겉옷 챙기기/, 'a 13° day swing adds a layer to pack');
});

test('weather failure is shown as a failure', () => {
  const p = JSON.stringify(prepPayload({ day: '2026-12-17', weather: null, rows: [] }, '12:00'));
  assert.match(p, /날씨 확인 실패/);
});

test('ESL target guard: the dishwasher label is refused, the new kitchen labels are allowed', () => {
  assert.throws(() => assertEslTarget('sensor.jubang_poshiji_373918104e61_battery'), /식기세척기/);
  assert.doesNotThrow(() => assertEslTarget('sensor.jubang_jubang_alrim1_battery'));
  assert.doesNotThrow(() => assertEslTarget('sensor.hyeongwan_hyeongwan_alrim_battery'));
  assert.throws(() => assertEslTarget(undefined, '현관'), /entity_id/);
});

test('screen job: writes on change only; scheduler debounces data changes', async () => {
  const db = openDb();
  const calls = [];
  const ha = { callService: async (d, s, data) => { calls.push(data); return { service_response: { dev: { status: 'sent' } } }; } };
  const base = { ha, entityId: 'sensor.jubang_jubang_alrim2_battery', getWeather: async () => weather() };
  assert.equal((await runScreen(db, 'fridge_kids', { ...base, nowSeoul: '2026-12-17T18:00' })).status, 'written');
  assert.equal((await runScreen(db, 'fridge_kids', { ...base, nowSeoul: '2026-12-17T18:30' })).status, 'unchanged', 'only the clock changed');
  assert.equal((await runScreen(db, 'fridge_kids', { ...base, nowSeoul: '2026-12-17T18:31', dryRun: true })).status, 'preview');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].dry_run, true);
  await assert.rejects(runScreen(db, 'door', { ...base, entityId: 'image.jubang_poshiji_373918104e61_preview_content', nowSeoul: '2026-12-17T07:30' }), /식기세척기/);

  const screens = createEslScreens({ db, ha, config: { fridge_kids: { entity_id: 'sensor.jubang_jubang_alrim2_battery' } },
    getWeather: async () => weather(), debounceMs: 5, log: () => {}, now: () => Date.parse('2026-12-17T09:40:00Z') });
  assert.deepEqual(screens.names, ['fridge_kids']);
  screens.notify('inventory'); screens.notify('inventory'); screens.notify('menu');
  await new Promise(r => setTimeout(r, 30));
  await screens.idle();
  assert.equal(calls.length, 2, 'unchanged content is not sent again, and menu changes do not touch the kids label');
  screens.stop();
});

function seedDaycare(db) {
  db.prepare("INSERT INTO kids (id, name, center_id, allergies, menu_alert) VALUES (1, '김진솔', 9, '[\"fish\"]', 1)").run();
  db.prepare("INSERT INTO menu_months (id, center_id, month, notice_id, notice_title, image_sha256, image_file) VALUES (1, 9, '2026-12', 1, 't', 'x', 'f')").run();
  const day = db.prepare('INSERT INTO menu_days (month_id, date, closed) VALUES (1, ?, ?)');
  const item = db.prepare("INSERT INTO menu_items (month_id, date, slot, position, name) VALUES (1, ?, 'lunch', ?, ?)");
  const mark = db.prepare("INSERT INTO menu_marks (item_id, child_id, auto_verdict) VALUES (?, 1, 'contains')");
  day.run('2026-12-25', 1);
  for (const [d, names] of [['2026-12-26', ['참치양배추볶음밥', '근대된장국']], ['2026-12-28', ['수수밥', '물만둣국']], ['2026-12-29', ['백미밥', '어묵국']], ['2026-12-30', ['쇠고기콩나물밥']], ['2026-12-31', ['흑미밥']]]) {
    day.run(d, 0);
    names.forEach((n, i) => item.run(d, i, n));
  }
  mark.run(db.prepare("SELECT id FROM menu_items WHERE name = '참치양배추볶음밥'").get().id);
  mark.run(db.prepare("SELECT id FROM menu_items WHERE name = '어묵국'").get().id);
  // A flagged snack: not shown, the labels check lunch only.
  const snack = db.prepare("INSERT INTO menu_items (month_id, date, slot, position, name) VALUES (1, '2026-12-28', 'morning_snack', 0, '잔멸치채소죽')").run();
  mark.run(snack.lastInsertRowid);
  db.prepare("INSERT INTO daycare_event_months (id, center_id, month, notice_id, notice_title, image_sha256) VALUES (1, 9, '2026-12', 2, '12월 행사표', 'y')").run();
  db.prepare("INSERT INTO daycare_events (month_id, date, kind, title, detail) VALUES (1, '2026-12-11', 'birthday', '생일파티', ''), (1, '2026-12-29', 'birthday', '생일파티', '꽃잎반'), (1, '2026-12-24', 'event', '산타행사', ''), (1, '2026-12-28', 'closed', '동계 교사 휴가 집중기간', '')").run();
}

test('upcoming daycare days: skips weekends (even Saturday care) and closed days, then "no sheet yet"', () => {
  const db = openDb();
  seedDaycare(db);
  const days = upcomingDaycareDays(db, '2026-12-25', 3);
  assert.deepEqual(days.map(d => d.day), ['2026-12-28', '2026-12-29', '2026-12-30'], '25th closed, 26th Saturday care skipped, 27th Sunday');
  assert.deepEqual(days[0].events.map(e => [e.kind, e.title]), [['event', '동계 교사 휴가 집중기간']], 'meals planned: open, the "closed" note becomes an event');
  const jan = upcomingDaycareDays(db, '2026-12-31', 4);
  assert.deepEqual(jan.map(d => [d.day, !!d.noSheet]), [['2026-12-31', false], ['2027-01-04', true], ['2027-01-05', true], ['2027-01-06', true]],
    'January has no sheet yet: 1/1 holiday skipped, weekdays listed as unknown, Saturday 1/2 not guessed');
});

test('냉장고 ① shows the next 3 daycare days with flags and the birthday party', async () => {
  const db = openDb();
  seedDaycare(db);
  const built = await buildScreen(db, 'fridge_prep', { nowSeoul: '2026-12-25T21:00', getWeather: async () => weather() });
  assert.equal(built.menu, '2026-12-28:none,2026-12-29:flagged,2026-12-30:none', 'the flagged morning snack on 12/28 is ignored');
  assertFits(built.payload);
  const text = JSON.stringify(built.payload);
  assert.match(text, /⚠ 진솔 생선: 어묵국/, 'given name, flagged lunch');
  assert.doesNotMatch(text, /잔멸치|간식/, 'snacks are not shown');
  assert.match(text, /생일파티/, 'birthday on 12/29 is in the three rows');
  assert.doesNotMatch(text, /다음 생일파티/);

  const later = await buildScreen(db, 'fridge_prep', { nowSeoul: '2026-12-29T21:00', getWeather: async () => weather() });
  assert.match(JSON.stringify(later.payload), /다음 생일파티: 1월 행사표 나오면 표시/, 'no later birthday yet: say it waits for the next sheet');
  db.prepare("INSERT INTO daycare_event_months (id, center_id, month, notice_id, notice_title, image_sha256) VALUES (2, 9, '2027-01', 3, '1월 행사표', 'z')").run();
  db.prepare("INSERT INTO daycare_events (month_id, date, kind, title) VALUES (2, '2027-01-08', 'birthday', '생일파티')").run();
  const jan = await buildScreen(db, 'fridge_prep', { nowSeoul: '2026-12-29T21:00', getWeather: async () => weather() });
  assert.match(JSON.stringify(jan.payload), /다음 생일파티 1\/8 \(금\)/, 'a birthday outside the rows is always shown');

  const door = await buildScreen(db, 'door', { nowSeoul: '2026-12-29T07:00', getWeather: async () => weather() });
  assert.equal(door.birthday, true);
  assert.match(JSON.stringify(door.payload), /오늘 생일파티/);
  const sat = await buildScreen(db, 'door', { nowSeoul: '2026-12-26T07:00', getWeather: async () => weather() });
  assert.equal(sat.menu, 'off', 'Saturday care is not used: the door shows a day off');
});
