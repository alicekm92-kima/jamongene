import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { openDb } from '../server/db/index.mjs';
import { createLlm } from '../server/core/llm.mjs';
import { createApp } from '../server/server.mjs';
import { judgeItem, originHits } from '../server/kids/risk.mjs';
import { alertMessage, findMenuNotice, getMonth, importMonth, markItem, riskSummary } from '../server/kids/menu.mjs';
import { runMonthly, targetMonth } from '../server/kids/monthly.mjs';

const CENTER = 900;
const KIDS = [{ id: 1, name: '첫째', center_id: CENTER }, { id: 2, name: '둘째', center_id: CENTER }];
const CONFIG = { kids: { 1: { allergies: ['fish'], menu_alert: true }, 2: { allergies: ['crustacean'], menu_alert: false } }, public_url: 'https://example.test' };

function sheet(month, overrides = {}) {
  const days = [];
  for (let d = 1; d <= 12; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    days.push({ date, closed: false, morning_snack: [{ name: '우유', allergens: [2] }],
      lunch: [{ name: '백미밥', allergens: [] }, { name: '백김치', allergens: [9] }], afternoon_snack: [], origin: '', unreadable: '', ...overrides[date] });
  }
  const [y, m] = month.split('-').map(Number);
  return { year: y, month: m, legend: [{ number: 7, name: '고등어' }], days };
}

function fakes({ month, output, image = 'img-v1', notices }) {
  const calls = { llm: 0 };
  const kidsnote = {
    children: async () => KIDS,
    notices: async () => notices ?? [{ id: 11, title: `<${month.slice(2, 4)}년 ${Number(month.slice(5))}월 식단 공지>`, created: '2026-11-30T09:00:00Z',
      attached_images: [{ original: 'https://up-kids-kage.kakao.com/dn/x/img.jpg' }] }],
    image: async () => Buffer.from(typeof image === 'function' ? image() : image),
  };
  const runner = async () => { calls.llm++; return { output: typeof output === 'function' ? output() : output, model: 'fake' }; };
  return { kidsnote, runner, calls };
}

const tmp = () => mkdtempSync(join(tmpdir(), 'fos-menu-'));

test('allergy rules: numbers and names, never a safe verdict', () => {
  assert.equal(judgeItem({ name: '고등어구이', allergens: [5, 6, 7] }, 'fish').verdict, 'contains');
  assert.equal(judgeItem({ name: '어묵파프리카무침', allergens: [5, 6] }, 'fish').verdict, 'contains');
  assert.equal(judgeItem({ name: '흰살생선조림', allergens: [] }, 'fish').verdict, 'contains');
  assert.equal(judgeItem({ name: '잔멸치채소죽', allergens: [] }, 'fish').verdict, 'contains');
  assert.equal(judgeItem({ name: '굴소스볶음우동', allergens: [5, 6, 18] }, 'fish').verdict, 'possible');
  assert.equal(judgeItem({ name: '김구이', allergens: [5] }, 'fish'), null);
  assert.equal(judgeItem({ name: '백김치', allergens: [9] }, 'fish'), null);
  assert.equal(judgeItem({ name: '백김치', allergens: [9] }, 'crustacean').verdict, 'contains');
  assert.deepEqual(originHits('흰살생선(동태): 러시아산', 'fish'), ['생선', '동태']);
});

test('menu notice lookup by title and month', () => {
  const n = (id, title, created) => ({ id, title, created, attached_images: [{}] });
  const list = [n(1, '<26년 12월 식단 공지>', '2026-11-30T00:00:00Z'), n(2, '12월 행사표입니다', '2026-11-27T00:00:00Z'),
    n(3, '4월 식단 안내 & 캠페인', '2026-03-31T00:00:00Z'), n(4, '<26년 11월 식단 공지>', '2026-10-30T00:00:00Z')];
  assert.equal(findMenuNotice(list, '2026-12').id, 1);
  assert.equal(findMenuNotice(list, '2026-04').id, 3);
  assert.equal(findMenuNotice(list, '2027-04'), null);
  assert.equal(findMenuNotice(list, '2027-01'), null);
  assert.equal(targetMonth('2026-12-16'), '2026-12');
  assert.equal(targetMonth('2026-12-23'), '2027-01');
});

test('import flags per child, parent marks survive a changed sheet', async t => {
  const dir = tmp(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openDb();
  let version = 1;
  const month = '2026-12';
  const output = () => sheet(month, {
    '2026-12-03': { lunch: [{ name: '고등어구이', allergens: [5, 6, 7] }, { name: '새우살양파국', allergens: [9] }] },
    '2026-12-05': { origin: '흰살생선(동태): 러시아산', lunch: [{ name: version === 1 ? '조림' : '동태조림', allergens: [] }] },
    '2026-12-08': { lunch: [{ name: '시금치나물', allergens: [] }] },
  });
  const f = fakes({ month, output, image: () => `img-v${version}` });
  const llm = createLlm(db, { runner: f.runner, enabled: true });
  await runMonthly(db, { llm, kidsnote: f.kidsnote, dataDir: dir, config: CONFIG, notifier: null, dryRun: true, today: '2026-12-01' });

  let view = getMonth(db, CENTER, month);
  let s1 = riskSummary(view, 1);
  assert.deepEqual(s1.risky.map(r => r.name), ['고등어구이']);
  assert.equal(s1.warnings.length, 1, 'origin row names a fish no item matched');
  assert.ok(riskSummary(view, 2).risky.some(r => r.name === '새우살양파국'));

  // Parent: 고등어 confirmed, and a missed dish marked by hand.
  const item = name => view.days.flatMap(d => [...d.slots.lunch]).find(i => i.name === name);
  markItem(db, item('고등어구이').id, { child_id: 1, verdict: 'risk', actor: 'mom' });
  markItem(db, item('시금치나물').id, { child_id: 1, verdict: 'risk', note: '멸치육수?' });
  view = getMonth(db, CENTER, month);
  assert.equal(riskSummary(view, 1).pending, 0);
  assert.deepEqual(riskSummary(view, 1).risky.map(r => r.name), ['고등어구이', '시금치나물']);
  assert.throws(() => markItem(db, item('고등어구이').id, { child_id: 1, verdict: 'safe' }), /risk/);

  // Same image → nothing re-read; changed image → re-read, marks kept by date/slot/name.
  assert.equal((await importMonth(db, { llm, kidsnote: f.kidsnote, dataDir: dir, centerId: CENTER, month })).status, 'unchanged');
  version = 2;
  const again = await importMonth(db, { llm, kidsnote: f.kidsnote, dataDir: dir, centerId: CENTER, month });
  assert.equal(again.status, 'imported');
  assert.equal(f.calls.llm, 2);
  view = getMonth(db, CENTER, month);
  const s2 = riskSummary(view, 1);
  assert.deepEqual(s2.risky.map(r => r.name).sort(), ['고등어구이', '동태조림', '시금치나물'].sort());
  assert.equal(s2.warnings.length, 0);
  assert.equal(view.notified_at, null, 'a changed sheet is alerted again');

  const msg = alertMessage(view, view.kids.find(k => k.id === 1), s2, 'https://example.test/menu.html');
  assert.match(msg.message, /첫째 12월 식단 생선 확인/);
  assert.match(msg.message, /12\/3\(목\) 고등어구이/);
  assert.match(msg.message, /틀릴 수 있어요/);
  assert.doesNotMatch(msg.message, /안전합니다/);
});

test('monthly job: alerts once, only for children with alerts on; not-posted is not an alert', async t => {
  const dir = tmp(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openDb();
  const sent = [];
  const notifier = { send: async m => sent.push(m) };
  const month = '2027-01';
  const f = fakes({ month, output: sheet(month) });
  const llm = createLlm(db, { runner: f.runner, enabled: true });
  const none = fakes({ month, output: sheet(month), notices: [] });
  const r0 = await runMonthly(db, { llm, kidsnote: none.kidsnote, dataDir: dir, config: CONFIG, notifier, today: '2026-12-21' });
  assert.equal(r0[0].status, 'not_posted');
  assert.equal(sent.length, 0);

  // Imported before any allergy was set up: nothing flagged, no alert yet.
  await runMonthly(db, { llm, kidsnote: f.kidsnote, dataDir: dir, config: {}, notifier: null, today: '2026-12-30' });
  await runMonthly(db, { llm, kidsnote: f.kidsnote, dataDir: dir, config: CONFIG, notifier, today: '2026-12-31' });
  assert.ok(riskSummary(getMonth(db, CENTER, month), 2).risky.length > 0, 'flags are re-run once allergies are set');
  await runMonthly(db, { llm, kidsnote: f.kidsnote, dataDir: dir, config: CONFIG, notifier, today: '2027-01-02' });
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /첫째 1월/);
  assert.match(sent[0].message, /안전하다는 뜻은 아니/);
  assert.equal(sent[0].link, 'https://example.test/menu.html?month=2027-01&child=1');
});

test('HTTP: read a month and mark an item', async t => {
  const dir = tmp(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openDb();
  const month = '2026-12';
  const f = fakes({ month, output: sheet(month, { '2026-12-02': { lunch: [{ name: '삼치구이', allergens: [5, 6] }] } }) });
  const llm = createLlm(db, { runner: f.runner, enabled: true });
  await runMonthly(db, { llm, kidsnote: f.kidsnote, dataDir: dir, config: CONFIG, notifier: null, dryRun: true, today: '2026-12-01' });
  const server = createServer(createApp({ db, llm, kidsnote: f.kidsnote, dataDir: dir })).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const view = await (await fetch(`${base}/api/kids/menu?month=${month}`)).json();
  const fish = view.days[1].slots.lunch[0];
  assert.equal(fish.marks[1].auto_verdict, 'contains');
  const res = await fetch(`${base}/api/kids/menu/items/${fish.id}/mark`, { method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ child_id: 1, verdict: 'risk' }) });
  assert.equal((await res.json()).user_verdict, 'risk');
  const img = await fetch(`${base}/api/kids/menu/image?month=${month}`);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(`${base}/api/kids/menu?month=2026-13`)).status, 400);
});
