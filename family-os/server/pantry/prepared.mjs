// Food cooked or portioned for the kids (국, 죽, 반찬, 소분 고기 …).
import { randomUUID } from 'node:crypto';
import { transaction } from '../db/index.mjs';
import { need } from '../core/errors.mjs';
import { daysBetween, seoulDay } from '../core/time.mjs';
import { applyAction, createLot, listLots } from './inventory.mjs';
import { checkUnit } from './ingredients.mjs';

export function upsertPreparedFood(db, food) {
  need(food?.name?.trim(), '음식 이름을 입력해 주세요.');
  need(!food.ready || ['ready', 'cook'].includes(food.ready), "ready는 'ready'(바로 데우기) 또는 'cook'(바로 조리하기)이에요.");
  const name = food.name.trim();
  food = { ...food, unit_label: checkUnit(food.unit_label) ?? undefined };
  db.prepare(`
    INSERT INTO prepared_foods (name, category, ready, unit_label, allergens, how_to, keep_days_fridge, keep_days_freezer)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      category = COALESCE(excluded.category, category), ready = COALESCE(?, ready),
      unit_label = COALESCE(?, unit_label), allergens = COALESCE(excluded.allergens, allergens),
      how_to = COALESCE(excluded.how_to, how_to),
      keep_days_fridge = COALESCE(excluded.keep_days_fridge, keep_days_fridge),
      keep_days_freezer = COALESCE(excluded.keep_days_freezer, keep_days_freezer)`).run(
    name, food.category ?? null, food.ready ?? 'ready', food.unit_label ?? '회분',
    food.allergens ? JSON.stringify(food.allergens) : null, food.how_to ?? null,
    food.keep_days_fridge ?? null, food.keep_days_freezer ?? null,
    food.ready ?? null, food.unit_label ?? null);
  const row = db.prepare('SELECT * FROM prepared_foods WHERE name = ?').get(name);
  if (Array.isArray(food.ingredient_ids)) {
    db.prepare('DELETE FROM prepared_food_ingredients WHERE prepared_food_id = ?').run(row.id);
    const add = db.prepare('INSERT INTO prepared_food_ingredients VALUES (?, ?)');
    for (const id of food.ingredient_ids) add.run(row.id, id);
  }
  return row;
}

/**
 * "소고기뭇국 세 팩 만들어놨어" — register portions and, optionally, use up the raw
 * ingredients in the same batch so undo restores both sides together.
 * input: { prepared_food_id | name, portions, location, spot, made_on, actor,
 *          consume: [{ lot_id, qty } | { lot_id, finish: true }] }
 */
export function cookBatch(db, input) {
  return transaction(db, () => {
    const food = input.prepared_food_id != null
      ? db.prepare('SELECT * FROM prepared_foods WHERE id = ?').get(input.prepared_food_id)
      : db.prepare('SELECT * FROM prepared_foods WHERE name = ?').get(String(input.name ?? '').trim())
        ?? upsertPreparedFood(db, { name: input.name, ready: input.ready, category: input.category, unit_label: input.unit_label });
    need(food, '등록되지 않은 조리 음식이에요.', 404);
    const batch_id = randomUUID();
    const lot = createLot(db, {
      prepared_food_id: food.id, qty: input.portions, location: input.location, spot: input.spot,
      made_on: input.made_on ?? seoulDay(), source: 'prepared', actor: input.actor, batch_id,
      unit_label: input.unit_label,
    });
    const used = (input.consume ?? []).map(c => applyAction(db, c.lot_id, {
      kind: c.finish ? 'finish' : 'use', qty: c.qty, actor: input.actor, batch_id,
      note: `${food.name} 조리에 사용`,
    }).lot);
    return { batch_id, lot, used };
  });
}

/**
 * What the kids can eat right now, grouped for the fridge ESL and the iPad card.
 * Includes prepared lots and general lots marked audience='kids' (아기 치즈 등).
 */
export function kidsFood(db, today = seoulDay()) {
  const lots = [...listLots(db, { kind: 'prepared' }), ...listLots(db, { kind: 'general', audience: 'kids' })]
    .filter(l => l.qty == null ? l.status !== '없음' : l.qty > 0);
  const items = lots.map(l => {
    const due = l.expiry_date ?? l.est_use_by;
    return {
      lot_id: l.id, name: l.name, qty: l.qty, status: l.status, unit: l.unit_label ?? '회분',
      location: l.location, spot: l.spot,
      // general kids items (아기 치즈, 소분 고기) have no ready flag: raw meat needs cooking.
      ready: l.ready ?? (['육류', '해산물'].includes(l.ingredient_category) ? 'cook' : 'ready'),
      made_on: l.made_on, age_days: l.made_on ? daysBetween(l.made_on, today) : null,
      due, due_is_estimate: !l.expiry_date && !!l.est_use_by,
      days_left: due ? daysBetween(today, due) : null,
    };
  });
  // Eat-first: fridge items made earliest, then anything within 1 day of its date.
  const firstCandidates = items
    .filter(i => (i.days_left != null && i.days_left <= 1) || (i.location === '냉장' && i.ready === 'ready' && i.age_days != null && i.age_days >= 2))
    .sort((a, b) => (a.days_left ?? 99) - (b.days_left ?? 99) || (b.age_days ?? 0) - (a.age_days ?? 0));
  const byName = (a, b) => a.name.localeCompare(b.name, 'ko');
  return {
    today,
    ready: items.filter(i => i.ready === 'ready').sort(byName),
    cook: items.filter(i => i.ready === 'cook').sort(byName),
    eat_first: firstCandidates.slice(0, 2).map(i => i.lot_id),
  };
}
