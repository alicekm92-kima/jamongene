// Fake household data for development without real accounts or hardware.
// Usage: node fixtures/seed.mjs [db path]   (refuses to touch a database that already has data)
import { openDb } from '../server/db/index.mjs';
import { createIngredient } from '../server/pantry/ingredients.mjs';
import { createLot } from '../server/pantry/inventory.mjs';
import { cookBatch, upsertPreparedFood } from '../server/pantry/prepared.mjs';
import { addDays, seoulDay } from '../server/core/time.mjs';

export function seed(db, today = seoulDay()) {
  const ing = {};
  for (const i of [
    { name: '우유', category: '유제품', measure: 'count', unit_label: '개', storage: '냉장', min_stock: 6, weekly_use: 14, shelf_days: 10 },
    { name: '계란', category: '달걀', measure: 'count', unit_label: '개', storage: '냉장', min_stock: 6, weekly_use: 12, shelf_days: 21 },
    { name: '아기 치즈', category: '유제품', measure: 'count', unit_label: '장', storage: '냉장', audience: 'kids', min_stock: 5, weekly_use: 7 },
    { name: '두부', category: '콩', measure: 'count', unit_label: '모', storage: '냉장', weekly_use: 2, shelf_days: 7 },
    { name: '소고기 국거리', category: '육류', measure: 'weight_g', unit_label: 'g', storage: '냉동', weekly_use: 300 },
    { name: '구이용 소고기', category: '육류', measure: 'portion', unit_label: '회분', storage: '냉장', audience: 'kids', shelf_days: 3 },
    { name: '무', category: '채소', measure: 'status', storage: '냉장' },
    { name: '양파', category: '채소', measure: 'status', storage: '실온' },
    { name: '감자', category: '채소', measure: 'status', storage: '실온' },
    { name: '간장', category: '조미료', measure: 'presence', storage: '실온', auto_shop: false },
  ]) ing[i.name] = createIngredient(db, i);

  createLot(db, { ingredient_id: ing['우유'].id, qty: 9, expiry_date: addDays(today, 6) });
  createLot(db, { ingredient_id: ing['계란'].id, qty: 4 });
  createLot(db, { ingredient_id: ing['아기 치즈'].id, qty: 12, expiry_date: addDays(today, 20) });
  createLot(db, { ingredient_id: ing['두부'].id, qty: 1, expiry_date: addDays(today, 1) });
  const beef = createLot(db, { ingredient_id: ing['소고기 국거리'].id, qty: 600, location: '냉동', made_on: addDays(today, -20) });
  const radish = createLot(db, { ingredient_id: ing['무'].id, status: '있음' });
  createLot(db, { ingredient_id: ing['양파'].id, status: '부족' });
  createLot(db, { ingredient_id: ing['감자'].id, status: '있음' });
  createLot(db, { ingredient_id: ing['간장'].id, status: '있음' });
  createLot(db, { ingredient_id: ing['구이용 소고기'].id, qty: 2, made_on: addDays(today, -1) });

  const soup = upsertPreparedFood(db, { name: '소고기뭇국', category: '국', ready: 'ready', keep_days_fridge: 3, keep_days_freezer: 30,
    how_to: '냉장 해동 후 냄비에 데우기', ingredient_ids: [ing['소고기 국거리'].id, ing['무'].id] });
  upsertPreparedFood(db, { name: '감자국', category: '국', ready: 'ready', keep_days_fridge: 3, keep_days_freezer: 30 });
  upsertPreparedFood(db, { name: '닭고기 완자', category: '고기', ready: 'cook', unit_label: '개', keep_days_freezer: 30, how_to: '해동 없이 팬에 굽기' });

  // Cooked last week: 300 g of beef went into the soup (batch → undo restores both).
  cookBatch(db, { prepared_food_id: soup.id, portions: 3, location: '냉동', made_on: addDays(today, -5),
    consume: [{ lot_id: beef.id, qty: 300 }] });
  cookBatch(db, { name: '감자국', portions: 1, location: '냉장', made_on: addDays(today, -2) });
  cookBatch(db, { name: '닭고기 완자', portions: 6, unit_label: '개', location: '냉동', made_on: addDays(today, -10) });
  void radish;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const path = process.argv[2] || new URL('../data/family-os.sqlite', import.meta.url).pathname;
  const db = openDb(path);
  if (db.prepare('SELECT COUNT(*) AS n FROM ingredients').get().n) {
    console.error(`Not seeding: ${path} already has data.`);
    process.exit(1);
  }
  seed(db);
  console.log(`Seeded ${path}`);
}
