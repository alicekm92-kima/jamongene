import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/index.mjs';
import { closetDay, closetModel, closetPayload, dustFor, outfitFor, textWidth, umbrellaFor } from '../server/esl/closet.mjs';
import { assertClosetTarget, runCloset } from '../server/esl/closet_job.mjs';

const weather = (over = {}) => ({
  day: '2026-12-17', code: 3, max: 4.4, min: -3.2, pop: 10, codes: [3, 3],
  at: h => (h === 8 ? { temp: -2, feels: -6 } : { temp: 1, feels: -2 }), pm10: 40, pm25: 20, ...over,
});

test('closet rules: outfit, umbrella, dust, day', () => {
  assert.equal(outfitFor(-6), '롱패딩 · 목도리');
  assert.equal(outfitFor(-12), '롱패딩 · 목도리 · 장갑');
  assert.equal(outfitFor(30), '반팔 · 반바지');
  assert.equal(umbrellaFor(70, [61]).alert, true);
  assert.equal(umbrellaFor(10, [0]).text, '우산 필요 없음');
  assert.equal(umbrellaFor(50, [71]).text, '눈 · 우산 챙기기');
  assert.equal(dustFor(null, null).text, '미세먼지 확인 불가', 'unknown dust is never "good"');
  assert.equal(dustFor(20, 50).alert, true, 'the worse of PM10/PM2.5 decides');
  assert.equal(closetDay('2026-12-16T05:00'), '2026-12-16');
  assert.equal(closetDay('2026-12-31T20:00'), '2027-01-01');
});

test('closet payload fits the 296×152 label', () => {
  const m = closetModel(weather({ code: 61, pop: 80, max: 20, min: 3, pm10: 200 }));
  assert.equal(m.outfit, '롱패딩 · 목도리');
  assert.equal(m.swing, true);
  const p = closetPayload(m, '05:00');
  for (const e of p.filter(e => e.type === 'text')) {
    const left = e.anchor === 'rt' ? e.x - textWidth(e.value, e.size) : e.x;
    const right = e.anchor === 'rt' ? e.x : e.x + textWidth(e.value, e.size);
    assert.ok(left >= 0 && right <= 296, `${e.value} fits horizontally`);
    assert.ok(e.y + e.size <= 152, `${e.value} fits vertically`);
  }
  assert.equal(p.find(e => e.type === 'text' && e.value.startsWith('우산')).color, 'red');
  assert.equal(p.find(e => e.type === 'text' && e.value.startsWith('미세먼지')).color, 'red');
});

test('closet job: writes on change only, refuses the kitchen label, failure is visible', async () => {
  const db = openDb();
  const calls = [];
  const ha = { callService: async (d, s, data) => { calls.push(data); return { service_response: { dev: { status: 'sent' } } }; } };
  const base = { ha, entityId: 'sensor.osbang_osbangnalssi_battery', getWeather: async () => weather() };

  assert.equal((await runCloset(db, { ...base, nowSeoul: '2026-12-17T05:00' })).status, 'written');
  assert.equal((await runCloset(db, { ...base, nowSeoul: '2026-12-17T05:30' })).status, 'unchanged', 'only the clock changed');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].dry_run, false);

  // Forecast down later the same day: keep the good screen.
  const down = { ...base, getWeather: async () => { throw new Error('timeout'); } };
  assert.equal((await runCloset(db, { ...down, nowSeoul: '2026-12-17T12:00' })).status, 'failed_kept');
  // Down for the next day's screen: show the failure instead of yesterday's weather.
  assert.equal((await runCloset(db, { ...down, nowSeoul: '2026-12-17T20:00' })).status, 'failed_written');
  assert.match(JSON.stringify(calls.at(-1).payload), /날씨 확인 실패/);

  await assert.rejects(runCloset(db, { ...base, entityId: 'sensor.jubang_poshiji_373918104e61_battery', nowSeoul: '2026-12-18T05:00' }), /주방/);
  assert.throws(() => assertClosetTarget(undefined), /entity_id/);

  // A failed send is an error, and nothing is recorded as written.
  const bad = { ...base, ha: { callService: async () => ({ service_response: { dev: { status: 'failed' } } }) }, getWeather: async () => weather({ max: 9 }) };
  await assert.rejects(runCloset(db, { ...bad, nowSeoul: '2026-12-18T05:00' }), /전송 실패/);
});
