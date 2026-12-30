// Kitchen home "식재료" card: three groups at a glance.
//   냉동        — everything in the freezer, with counts
//   조리(냉장)  — cooked food kept in the fridge, with counts
//   야채·고기   — fresh produce and meat by name only (있음/없음); a tap means used up
import { transaction } from '../db/index.mjs';
import { need } from '../core/errors.mjs';
import { applyAction, createLot, listLots } from './inventory.mjs';
import { createIngredient } from './ingredients.mjs';

const VEG = /채소|야채|과일|버섯|나물/;
const MEAT = /육류|고기|해산물|생선|수산|계란|달걀/;
const CATEGORY = { veg: '채소', meat: '육류' };

/** 'veg' | 'meat' | null from an ingredient's free-text category. */
export function freshType(category) {
  if (!category) return null;
  return VEG.test(category) ? 'veg' : MEAT.test(category) ? 'meat' : null;
}

const has = l => l.qty == null ? l.status !== '없음' : l.qty > 0;
const byName = (a, b) => a.name.localeCompare(b.name, 'ko');
const counted = l => ({ lot_id: l.id, name: l.name, qty: l.qty, status: l.status, measure: l.measure,
  unit: l.unit_label ?? (l.kind === 'prepared' ? '회분' : ''), kind: l.kind });

export function pantryBoard(db) {
  const lots = listLots(db).filter(has);
  const frozen = lots.filter(l => l.location === '냉동').map(counted).sort(byName);
  const cooked = lots.filter(l => l.location !== '냉동' && l.kind === 'prepared').map(counted).sort(byName);
  const fresh = lots.filter(l => l.location !== '냉동' && l.kind !== 'prepared')
    .map(l => ({ lot_id: l.id, name: l.name, type: freshType(l.ingredient_category), measure: l.measure }))
    .filter(f => f.type).sort((a, b) => a.type.localeCompare(b.type) * -1 || byName(a, b));   // veg first
  return { frozen, cooked, fresh,
    counts: { veg: fresh.filter(f => f.type === 'veg').length, meat: fresh.filter(f => f.type === 'meat').length } };
}

/**
 * Quick add from the kitchen home: a vegetable or meat by name, kept in the fridge as 있음.
 * An existing ingredient is reused (its lot set back to 있음) so names never double up.
 */
export function addFresh(db, { name, type, actor }) {
  need(type === 'veg' || type === 'meat', '야채인지 고기인지 골라 주세요.');
  const n = String(name ?? '').trim().slice(0, 30);
  need(n, '이름을 적어 주세요.');
  return transaction(db, () => {
    let ing = db.prepare('SELECT * FROM ingredients WHERE name = ? AND archived_at IS NULL').get(n);
    if (!ing) ing = createIngredient(db, { name: n, category: CATEGORY[type], measure: 'presence', storage: '냉장', audience: 'family' });
    const open = listLots(db).find(l => l.ingredient_id === ing.id && l.location !== '냉동');
    if (open && open.qty == null) {
      if (open.status === '있음') return { lot: open, transaction_id: null };
      return applyAction(db, open.id, { kind: 'status', status: '있음', actor });
    }
    const status = ing.measure === 'status' || ing.measure === 'presence' ? '있음' : undefined;
    const r = createLot(db, { ingredient_id: ing.id, location: '냉장', status, qty: status ? undefined : 1, actor });
    return { lot: r, transaction_id: r.transaction_id };
  });
}
