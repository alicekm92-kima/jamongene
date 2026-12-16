import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/index.mjs';
import { getLot, undo, history } from '../server/pantry/inventory.mjs';
import { cookBatch, kidsFood } from '../server/pantry/prepared.mjs';
import { seed } from '../fixtures/seed.mjs';

const TODAY = '2026-12-16';

test('seeded kids food matches the fridge ESL example', () => {
  const db = openDb();
  seed(db, TODAY);
  const view = kidsFood(db, TODAY);
  const line = i => `${i.name} ${i.qty}${i.unit} ${i.location}`;
  assert.deepEqual(view.ready.map(line), ['감자국 1회분 냉장', '소고기뭇국 3회분 냉동', '아기 치즈 12장 냉장']);
  assert.deepEqual(view.cook.map(line), ['구이용 소고기 2회분 냉장', '닭고기 완자 6개 냉동']);
  const first = view.eat_first.map(id => getLot(db, id).name);
  assert.equal(first[0], '감자국', '2-day-old fridge soup is eaten first');
});

test('cooking uses raw ingredients in one batch; undo restores both', () => {
  const db = openDb();
  seed(db, TODAY);
  const beef = db.prepare("SELECT l.* FROM inventory_lots l JOIN ingredients i ON i.id = l.ingredient_id WHERE i.name = '소고기 국거리'").get();
  assert.equal(beef.qty, 300, 'seed already used 300 g for the soup');
  const { lot, used } = cookBatch(db, { name: '소고기뭇국', portions: 2, location: '냉장', made_on: TODAY,
    consume: [{ lot_id: beef.id, qty: 300 }] });
  assert.equal(used[0].qty, 0);
  assert.ok(used[0].closed_at);
  const addTx = history(db, lot.id).at(-1);
  undo(db, addTx.id);
  assert.equal(getLot(db, beef.id).qty, 300, 'raw beef back');
  assert.ok(getLot(db, lot.id).closed_at, 'cooked portions gone');
});

test('cooking fails as a whole when a raw ingredient is short', () => {
  const db = openDb();
  seed(db, TODAY);
  const before = db.prepare('SELECT COUNT(*) AS n FROM inventory_lots').get().n;
  const beef = db.prepare("SELECT l.id FROM inventory_lots l JOIN ingredients i ON i.id = l.ingredient_id WHERE i.name = '소고기 국거리'").get();
  assert.throws(() => cookBatch(db, { name: '소고기뭇국', portions: 2, location: '냉장', consume: [{ lot_id: beef.id, qty: 9999 }] }));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inventory_lots').get().n, before, 'nothing half-written');
});
