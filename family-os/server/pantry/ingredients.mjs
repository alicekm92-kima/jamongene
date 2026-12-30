import { need } from '../core/errors.mjs';

const MEASURES = ['count', 'weight_g', 'portion', 'status', 'presence'];
const FIELDS = ['name', 'category', 'measure', 'unit_label', 'storage', 'audience', 'min_stock', 'weekly_use',
  'auto_shop', 'allergens', 'shelf_days', 'note'];

// A unit is a word (개, 팩, 봉). A bare number there was the 수량 typed into the wrong box,
// and it rendered as 5 + "5" = "55".
export function checkUnit(unit) {
  if (unit == null) return null;
  const u = String(unit).trim();
  if (!u) return null;
  need(!/^[\d.,\s]+$/.test(u), '단위에는 숫자 말고 개·팩·봉 같은 말을 넣어 주세요. 수량은 "얼마나" 칸에 적어요.');
  need(u.length <= 10, '단위는 10자까지예요.');
  return u;
}

function clean(input) {
  const out = {};
  for (const key of FIELDS) if (input[key] !== undefined) out[key] = input[key];
  if (out.name !== undefined) { out.name = String(out.name).trim(); need(out.name, '식재료 이름을 입력해 주세요.'); }
  if (out.unit_label !== undefined) out.unit_label = checkUnit(out.unit_label);
  if (out.measure !== undefined) need(MEASURES.includes(out.measure), '관리 방식이 올바르지 않아요.');
  if (out.storage != null) need(['냉장', '냉동', '실온'].includes(out.storage), '보관 위치가 올바르지 않아요.');
  if (out.audience !== undefined) need(['family', 'kids'].includes(out.audience), '대상이 올바르지 않아요.');
  if (Array.isArray(out.allergens)) out.allergens = JSON.stringify(out.allergens);
  if (typeof out.auto_shop === 'boolean') out.auto_shop = out.auto_shop ? 1 : 0;
  return out;
}

export function createIngredient(db, input) {
  const row = clean(input);
  need(row.name, '식재료 이름을 입력해 주세요.');
  need(!db.prepare('SELECT 1 FROM ingredients WHERE name = ?').get(row.name), '이미 있는 식재료예요.', 409);
  const keys = Object.keys(row);
  const { lastInsertRowid } = db.prepare(`INSERT INTO ingredients (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
    .run(...keys.map(k => row[k]));
  return getIngredient(db, lastInsertRowid);
}

export function updateIngredient(db, id, input) {
  const row = clean(input);
  const keys = Object.keys(row);
  need(keys.length, '바꿀 내용이 없어요.');
  need(getIngredient(db, id), '식재료를 찾을 수 없어요.', 404);
  db.prepare(`UPDATE ingredients SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => row[k]), id);
  return getIngredient(db, id);
}

export const getIngredient = (db, id) => db.prepare('SELECT * FROM ingredients WHERE id = ?').get(id);

export function listIngredients(db, { q } = {}) {
  return q
    ? db.prepare("SELECT * FROM ingredients WHERE archived_at IS NULL AND name LIKE ? ORDER BY name").all(`%${q}%`)
    : db.prepare('SELECT * FROM ingredients WHERE archived_at IS NULL ORDER BY category, name').all();
}
