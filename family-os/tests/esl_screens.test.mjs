import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/index.mjs';
import { textWidth } from '../server/esl/closet.mjs';
import { doorPayload, KIDS_OUTFIT, kidsOutfitFor, kidsPayload, menuModel, prepPayload, SCREEN_SIZE } from '../server/esl/screens.mjs';
import { createEslScreens, runScreen } from '../server/esl/screens_job.mjs';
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
  assert.doesNotMatch(JSON.stringify(prepPayload({ day: '2026-12-17', weather: weather(), menu: none }, '21:00')), /안전|괜찮/);

  assert.equal(menuModel({ day: '2026-12-17', alertKids: [jinsol], kidsFood: food, menuKids: [] }).status, 'unknown');
  assert.equal(menuModel({ day: '2026-12-19', alertKids: [jinsol], kidsFood: food, menuKids: [] }).status, 'off', 'Saturday');
});

test('the three 4.2" screens fit 400×300 with long content', () => {
  const longMenu = menuModel({ day: '2026-12-17', alertKids: [jinsol], kidsFood: food, menuKids: menuDay([
    { slot: 'lunch', slot_label: '점심', name: '고등어무조림과 동태살미역국', verdict: 'contains' },
    { slot: 'afternoon_snack', slot_label: '오후간식', name: '어묵꼬치와 보리차', verdict: 'possible' }]) });
  const wet = weather({ pop: 80, codes: [61], pm10: 120, pm25: 60 });
  for (const p of [
    prepPayload({ day: '2026-12-17', weather: wet, menu: longMenu }, '21:00'),
    prepPayload({ day: '2026-12-19', weather: null, menu: { status: 'off', text: '어린이집 쉬는 날' } }, '12:00'),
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
    assertFits(prepPayload({ day: '2026-12-19', weather: w, menu }, '21:00'));
    assertFits(doorPayload({ day: '2026-12-19', today: '2026-12-19', weather: w, menu }, '07:30'));
  }
  const spring = JSON.stringify(prepPayload({ day: '2026-04-11', weather: weather({ max: 21, min: 8, at: () => ({ temp: 10, feels: 10 }) }), menu }, '21:00'));
  assert.match(spring, /겉옷 챙기기/, 'a 13° day swing adds a layer to pack');
});

test('weather failure is shown as a failure', () => {
  const p = JSON.stringify(prepPayload({ day: '2026-12-17', weather: null, menu: { status: 'none', kids: [] } }, '12:00'));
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
