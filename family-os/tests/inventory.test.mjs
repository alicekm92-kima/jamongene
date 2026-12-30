import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/index.mjs';
import { createIngredient } from '../server/pantry/ingredients.mjs';
import { applyAction, createLot, dueSoon, history, listLots, recentTransactions, stockOverview, undo } from '../server/pantry/inventory.mjs';

const setup = () => {
  const db = openDb();
  const milk = createIngredient(db, { name: '우유', measure: 'count', storage: '냉장', unit_label: '개' });
  const onion = createIngredient(db, { name: '양파', measure: 'status', storage: '실온' });
  const salt = createIngredient(db, { name: '소금', measure: 'presence', storage: '실온' });
  return { db, milk, onion, salt };
};

test('use, finish and the ledger keep counts', () => {
  const { db, milk } = setup();
  const lot = createLot(db, { ingredient_id: milk.id, qty: 3 });
  assert.equal(lot.qty, 3);
  assert.equal(lot.location, '냉장');
  assert.equal(applyAction(db, lot.id, { kind: 'use_one' }).lot.qty, 2);
  const done = applyAction(db, lot.id, { kind: 'finish' }).lot;
  assert.equal(done.qty, 0);
  assert.ok(done.closed_at, 'finished lot leaves the open list');
  assert.equal(listLots(db).length, 0);
  assert.equal(history(db, lot.id).length, 3);
});

test('cannot use more than is left; adjust fixes the real count', () => {
  const { db, milk } = setup();
  const lot = createLot(db, { ingredient_id: milk.id, qty: 2 });
  assert.throws(() => applyAction(db, lot.id, { kind: 'use', qty: 5 }), { status: 409 });
  assert.equal(applyAction(db, lot.id, { kind: 'adjust', qty: 7 }).lot.qty, 7);
});

test('undo restores the previous state and cannot be repeated', () => {
  const { db, milk } = setup();
  const lot = createLot(db, { ingredient_id: milk.id, qty: 2 });
  const { transaction_id } = applyAction(db, lot.id, { kind: 'finish' });
  const { lots } = undo(db, transaction_id);
  assert.equal(lots[0].qty, 2);
  assert.equal(lots[0].closed_at, null);
  assert.throws(() => undo(db, transaction_id), { status: 409 });
});

test('move changes location and undo moves it back', () => {
  const { db, milk } = setup();
  const lot = createLot(db, { ingredient_id: milk.id, qty: 1 });
  const { transaction_id, lot: moved } = applyAction(db, lot.id, { kind: 'move', location: '냉동', spot: '2칸' });
  assert.equal(moved.location, '냉동');
  assert.equal(moved.spot, '2칸');
  assert.equal(undo(db, transaction_id).lots[0].location, '냉장');
});

test('status items: 있음 → 부족 → 없음 stays visible', () => {
  const { db, onion } = setup();
  const lot = createLot(db, { ingredient_id: onion.id });
  assert.equal(lot.status, '있음');
  assert.equal(lot.qty, null);
  assert.equal(applyAction(db, lot.id, { kind: 'mark_low' }).lot.status, '부족');
  const gone = applyAction(db, lot.id, { kind: 'finish' }).lot;
  assert.equal(gone.status, '없음');
  assert.equal(gone.closed_at, null, 'status items stay listed as 없음');
  assert.throws(() => applyAction(db, lot.id, { kind: 'use', qty: 1 }), { status: 400 });
});

test('presence items only accept 있음/없음', () => {
  const { db, salt } = setup();
  const lot = createLot(db, { ingredient_id: salt.id });
  assert.throws(() => applyAction(db, lot.id, { kind: 'status', status: '부족' }), { status: 400 });
  assert.throws(() => applyAction(db, lot.id, { kind: 'mark_low' }), { status: 400 });
  assert.equal(applyAction(db, lot.id, { kind: 'status', status: '없음' }).lot.status, '없음');
});

test('mark_low on a counted item is cleared by restocking', () => {
  const { db, milk } = setup();
  const lot = createLot(db, { ingredient_id: milk.id, qty: 1 });
  assert.equal(applyAction(db, lot.id, { kind: 'mark_low' }).lot.status, '부족');
  assert.equal(applyAction(db, lot.id, { kind: 'adjust', qty: 6 }).lot.status, null);
});

test('discard is recorded and closes the lot', () => {
  const { db, milk } = setup();
  const lot = createLot(db, { ingredient_id: milk.id, qty: 2 });
  const out = applyAction(db, lot.id, { kind: 'discard', note: '상함' }).lot;
  assert.ok(out.closed_at);
  assert.equal(history(db, lot.id)[0].kind, 'discard');
});

test('no estimated date is invented as a real expiry date', () => {
  const { db } = setup();
  const tofu = createIngredient(db, { name: '두부', measure: 'count', storage: '냉장', shelf_days: 7 });
  const lot = createLot(db, { ingredient_id: tofu.id, qty: 1, made_on: '2026-12-01' });
  assert.equal(lot.expiry_date, null);
  assert.equal(lot.est_use_by, '2026-12-08');
});

test('input validation', () => {
  const { db, milk } = setup();
  assert.throws(() => createLot(db, { ingredient_id: milk.id, qty: 0 }), { status: 400 });
  assert.throws(() => createLot(db, { ingredient_id: milk.id, qty: 1, location: '베란다' }), { status: 400 });
  assert.throws(() => createLot(db, { ingredient_id: milk.id, qty: 1, expiry_date: '12/20' }), { status: 400 });
  assert.throws(() => createLot(db, { ingredient_id: 999, qty: 1 }), { status: 404 });
});

test('an added lot can be undone right away', () => {
  const { db, milk } = setup();
  const lot = createLot(db, { ingredient_id: milk.id, qty: 4 });
  assert.ok(lot.transaction_id);
  undo(db, lot.transaction_id);
  assert.equal(listLots(db).length, 0, 'undoing the add removes the lot from the list');
});

test('overview sums lots and flags low stock', () => {
  const { db, milk, onion } = setup();
  db.prepare('UPDATE ingredients SET min_stock = 6 WHERE id = ?').run(milk.id);
  const egg = createIngredient(db, { name: '계란', measure: 'count', storage: '냉장', min_stock: 6 });
  createLot(db, { ingredient_id: milk.id, qty: 3 });
  createLot(db, { ingredient_id: milk.id, qty: 4, location: '냉동' });
  createLot(db, { ingredient_id: onion.id, status: '부족' });
  const rows = Object.fromEntries(stockOverview(db).map(r => [r.name, r]));
  assert.equal(rows['우유'].qty, 7);
  assert.equal(rows['우유'].low, false);
  assert.deepEqual(rows['우유'].locations.sort(), ['냉동', '냉장']);
  assert.equal(rows['양파'].status, '부족');
  assert.equal(rows['양파'].low, true);
  assert.equal(rows['계란'].qty, 0, 'no lot but a minimum: listed as empty');
  assert.equal(rows['계란'].low, true);
  assert.equal(rows['소금'], undefined, 'no lot and no minimum: not listed');
  void egg;
});

test('due soon lists near dates and marks estimates', () => {
  const { db, milk } = setup();
  createLot(db, { ingredient_id: milk.id, qty: 1, expiry_date: '2026-12-25' });
  createLot(db, { ingredient_id: milk.id, qty: 1, expiry_date: '2027-01-30' });
  const due = dueSoon(db, { today: '2026-12-24' });
  assert.equal(due.length, 1);
  assert.equal(due[0].due, '2026-12-25');
  assert.equal(due[0].due_is_estimate, false);
});

test('recent transactions show names and undone state', () => {
  const { db, milk } = setup();
  const lot = createLot(db, { ingredient_id: milk.id, qty: 2 });
  const { transaction_id } = applyAction(db, lot.id, { kind: 'use_one' });
  undo(db, transaction_id);
  const recent = recentTransactions(db);
  assert.equal(recent[0].kind, 'undo');
  const use = recent.find(t => t.id === transaction_id);
  assert.equal(use.name, '우유');
  assert.equal(use.undone, 1);
});

test('a bare number is refused as a unit (5 + "5" showed as 55)', async () => {
  const { openDb } = await import('../server/db/index.mjs');
  const { createIngredient, updateIngredient } = await import('../server/pantry/ingredients.mjs');
  const { createLot } = await import('../server/pantry/inventory.mjs');
  const db = openDb(':memory:');
  assert.throws(() => createIngredient(db, { name: '라구소스', measure: 'count', storage: '냉동', unit_label: '5' }), /단위/);
  const ing = createIngredient(db, { name: '라구소스', measure: 'count', storage: '냉동', unit_label: ' 팩 ' });
  assert.equal(ing.unit_label, '팩');
  assert.throws(() => updateIngredient(db, ing.id, { unit_label: '2.5' }), /단위/);
  assert.throws(() => createLot(db, { ingredient_id: ing.id, location: '냉동', qty: 5, unit_label: '5' }), /단위/);
  assert.equal(createLot(db, { ingredient_id: ing.id, location: '냉동', qty: 5 }).unit_label, '팩');
});
