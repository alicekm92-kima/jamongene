import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/index.mjs';
import { addFresh, freshType, pantryBoard } from '../server/pantry/board.mjs';
import { applyAction, createLot } from '../server/pantry/inventory.mjs';
import { createIngredient } from '../server/pantry/ingredients.mjs';

test('pantry board: 냉동 / 조리(냉장) counted, 야채·고기 by name; a tap uses it up', () => {
  const db = openDb();
  const ragu = createIngredient(db, { name: '라구소스', measure: 'count', unit_label: '팩', storage: '냉동' });
  createLot(db, { ingredient_id: ragu.id, location: '냉동', qty: 5 });
  const milk = createIngredient(db, { name: '우유', category: '유제품', measure: 'presence', storage: '냉장' });
  createLot(db, { ingredient_id: milk.id, location: '냉장' });

  const a = addFresh(db, { name: ' 애호박 ', type: 'veg' });
  addFresh(db, { name: '소고기', type: 'meat' });
  addFresh(db, { name: '애호박', type: 'veg' });   // again: no second row
  let b = pantryBoard(db);
  assert.deepEqual(b.frozen.map(f => [f.name, f.qty, f.unit]), [['라구소스', 5, '팩']]);
  assert.deepEqual(b.fresh.map(f => [f.name, f.type]), [['애호박', 'veg'], ['소고기', 'meat']], '우유 is neither');
  assert.deepEqual(b.counts, { veg: 1, meat: 1 });

  applyAction(db, a.lot.id, { kind: 'finish' });
  b = pantryBoard(db);
  assert.deepEqual(b.fresh.map(f => f.name), ['소고기'], 'used up → gone');
  addFresh(db, { name: '애호박', type: 'veg' });
  assert.equal(pantryBoard(db).counts.veg, 1, 'bought again → back');

  assert.equal(freshType('해산물'), 'meat');
  assert.equal(freshType('과일'), 'veg');
  assert.equal(freshType(null), null);
  assert.throws(() => addFresh(db, { name: '두부', type: 'x' }), { status: 400 });
});
