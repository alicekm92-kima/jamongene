// Inventory ledger. Lots are what is physically in the house; every change is an
// inventory_transactions row. The lot's qty/status/location columns are a cache
// rebuilt by replaying the transactions that have not been undone.
import { randomUUID } from 'node:crypto';
import { transaction } from '../db/index.mjs';
import { fail, need } from '../core/errors.mjs';
import { addDays, isDay, seoulDay } from '../core/time.mjs';
import { checkUnit } from './ingredients.mjs';

export const LOCATIONS = ['냉장', '냉동', '실온'];
export const NUMERIC = new Set(['count', 'weight_g', 'portion']);
const STATUS_VALUES = { status: ['있음', '부족', '없음'], presence: ['있음', '없음'] };
const LOW = '부족';

const now = () => new Date().toISOString();
const round = n => Math.round(n * 1000) / 1000;

/**
 * Create a lot with its opening 'add' transaction.
 * input: { ingredient_id | prepared_food_id, location, qty | status, spot, expiry_date,
 *          made_on, measure, unit_label, source, source_ref, actor, batch_id, note }
 */
export function createLot(db, input) {
  return transaction(db, () => {
    const prepared = input.prepared_food_id != null;
    const base = prepared
      ? db.prepare('SELECT * FROM prepared_foods WHERE id = ?').get(input.prepared_food_id)
      : db.prepare('SELECT * FROM ingredients WHERE id = ? AND archived_at IS NULL').get(input.ingredient_id);
    need(base, prepared ? '등록되지 않은 조리 음식이에요.' : '등록되지 않은 식재료예요.', 404);

    const measure = input.measure ?? (prepared ? 'portion' : base.measure);
    const location = input.location ?? base.storage;
    need(LOCATIONS.includes(location), '보관 위치(냉장·냉동·실온)를 골라 주세요.');
    for (const key of ['expiry_date', 'made_on']) {
      need(input[key] == null || isDay(input[key]), '날짜는 YYYY-MM-DD 형식이어야 해요.');
    }
    let qtyDelta = 0;
    let status = null;
    if (NUMERIC.has(measure)) {
      qtyDelta = Number(input.qty);
      need(Number.isFinite(qtyDelta) && qtyDelta > 0, '수량은 0보다 커야 해요.');
    } else {
      status = input.status ?? '있음';
      need(STATUS_VALUES[measure].includes(status), `상태는 ${STATUS_VALUES[measure].join('/')} 중 하나예요.`);
    }

    const { lastInsertRowid: lotId } = db.prepare(`
      INSERT INTO inventory_lots (kind, ingredient_id, prepared_food_id, measure, unit_label, location, spot,
                                  expiry_date, est_use_by, made_on, source, source_ref)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      prepared ? 'prepared' : 'general', prepared ? null : base.id, prepared ? base.id : null,
      measure, checkUnit(input.unit_label) ?? base.unit_label ?? null, location, input.spot ?? null,
      input.expiry_date ?? null, estimateUseBy(base, prepared, location, input.made_on),
      input.made_on ?? null, input.source ?? 'manual', input.source_ref ?? null);

    const txId = insertTx(db, {
      lot_id: lotId, kind: 'add', qty_delta: qtyDelta, status_to: status, location_to: location,
      spot_to: input.spot ?? null, batch_id: input.batch_id, actor: input.actor, note: input.note,
    });
    // transaction_id lets the UI offer "취소" right after adding.
    return { ...refresh(db, lotId), transaction_id: txId };
  });
}

/** Estimated use-by: only ever an estimate, never written into expiry_date. */
function estimateUseBy(base, prepared, location, madeOn) {
  const start = madeOn ?? seoulDay();
  const days = prepared
    ? (location === '냉동' ? base.keep_days_freezer : location === '냉장' ? base.keep_days_fridge : null)
    : (location === '냉동' ? null : base.shelf_days);
  return days ? addDays(start, days) : null;
}

/**
 * Apply one user action to a lot.
 * action.kind: use | use_one | finish | mark_low | discard | move | adjust | status
 */
export function applyAction(db, lotId, action) {
  return transaction(db, () => {
    const lot = getLot(db, lotId);
    need(lot, '재고 항목을 찾을 수 없어요.', 404);
    const numeric = NUMERIC.has(lot.measure);
    const tx = { lot_id: lot.id, kind: action.kind, actor: action.actor, note: action.note, batch_id: action.batch_id };

    switch (action.kind) {
      case 'use_one':
      case 'use': {
        need(numeric, '이 항목은 수량 대신 상태(있음·부족·없음)로 관리해요.');
        need(!lot.closed_at, '이미 다 먹었거나 정리한 항목이에요.', 409);
        const qty = action.kind === 'use_one' ? 1 : Number(action.qty);
        need(Number.isFinite(qty) && qty > 0, '사용량은 0보다 커야 해요.');
        need(qty <= lot.qty + 1e-9, `남은 양(${lot.qty})보다 많이 쓸 수 없어요. 실제 수량을 '수량 고치기'로 맞춰 주세요.`, 409);
        Object.assign(tx, { kind: 'use', qty_delta: -qty });
        break;
      }
      case 'finish':
        need(!lot.closed_at, '이미 다 먹었거나 정리한 항목이에요.', 409);
        Object.assign(tx, numeric ? { qty_delta: -lot.qty } : { status_to: '없음' });
        break;
      case 'discard': {
        need(!lot.closed_at, '이미 다 먹었거나 정리한 항목이에요.', 409);
        const qty = action.qty == null ? lot.qty : Number(action.qty);
        if (numeric) {
          need(Number.isFinite(qty) && qty > 0 && qty <= lot.qty + 1e-9, '버릴 양을 확인해 주세요.');
          tx.qty_delta = -qty;
        } else {
          tx.status_to = '없음';
        }
        break;
      }
      case 'mark_low':
        need(lot.measure !== 'presence', '조미료는 있음/없음으로만 표시해요.');
        tx.status_to = LOW;
        break;
      case 'status':
        need(!numeric, '수량으로 관리하는 항목이에요. 사용 또는 수량 고치기를 써 주세요.');
        need(STATUS_VALUES[lot.measure].includes(action.status), `상태는 ${STATUS_VALUES[lot.measure].join('/')} 중 하나예요.`);
        tx.status_to = action.status;
        break;
      case 'move':
        need(LOCATIONS.includes(action.location), '옮길 위치(냉장·냉동·실온)를 골라 주세요.');
        Object.assign(tx, { location_to: action.location, spot_to: action.spot ?? null });
        break;
      case 'adjust': {
        need(numeric, '이 항목은 상태 바꾸기를 써 주세요.');
        const target = Number(action.qty);
        need(Number.isFinite(target) && target >= 0, '실제 수량을 0 이상으로 입력해 주세요.');
        need(target !== lot.qty, '지금 수량과 같아요.');
        tx.qty_delta = round(target - lot.qty);
        break;
      }
      default:
        fail(400, `알 수 없는 동작이에요: ${action.kind}`);
    }
    const id = insertTx(db, tx);
    return { transaction_id: id, lot: refresh(db, lot.id) };
  });
}

/**
 * Undo a transaction. If it belongs to a batch (e.g. a cooking session that also used
 * raw ingredients), the whole batch is undone together so counts never double up.
 */
export function undo(db, txId, actor) {
  return transaction(db, () => {
    const target = db.prepare('SELECT * FROM inventory_transactions WHERE id = ?').get(txId);
    need(target, '기록을 찾을 수 없어요.', 404);
    need(target.kind !== 'undo', '취소 기록은 다시 취소할 수 없어요. 필요하면 수량을 고쳐 주세요.', 409);
    const group = target.batch_id
      ? db.prepare('SELECT * FROM inventory_transactions WHERE batch_id = ? AND kind <> \'undo\' ORDER BY id').all(target.batch_id)
      : [target];
    const reversed = db.prepare('SELECT 1 FROM inventory_transactions WHERE reverses_id = ?');
    need(group.every(t => !reversed.get(t.id)), '이미 취소한 기록이에요.', 409);

    const batch = randomUUID();
    const lots = new Set();
    for (const t of group) {
      insertTx(db, { lot_id: t.lot_id, kind: 'undo', reverses_id: t.id, batch_id: batch, actor, qty_delta: -t.qty_delta });
      lots.add(t.lot_id);
    }
    // Lots whose state then contradicts a later still-valid transaction are reported, not hidden.
    return { undone: group.map(t => t.id), lots: [...lots].map(id => refresh(db, id)) };
  });
}

function insertTx(db, t) {
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO inventory_transactions (lot_id, kind, qty_delta, status_to, location_to, spot_to, batch_id, reverses_id, actor, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    t.lot_id, t.kind, t.qty_delta ?? 0, t.status_to ?? null, t.location_to ?? null, t.spot_to ?? null,
    t.batch_id ?? null, t.reverses_id ?? null, t.actor ?? null, t.note ?? null);
  return Number(lastInsertRowid);
}

/** Rebuild a lot's cached state from its effective (not undone) transactions. */
export function refresh(db, lotId) {
  const lot = db.prepare('SELECT * FROM inventory_lots WHERE id = ?').get(lotId);
  const txs = db.prepare(`
    SELECT t.* FROM inventory_transactions t
    WHERE t.lot_id = ? AND t.kind <> 'undo'
      AND NOT EXISTS (SELECT 1 FROM inventory_transactions u WHERE u.reverses_id = t.id)
    ORDER BY t.id`).all(lotId);
  const numeric = NUMERIC.has(lot.measure);
  let qty = 0, status = null, location = lot.location, spot = lot.spot, closedAt = null, discarded = false;
  for (const t of txs) {
    qty = round(qty + t.qty_delta);
    if (t.location_to) { location = t.location_to; spot = t.spot_to; }
    if (t.status_to) status = t.status_to;
    // A numeric lot's 부족 flag clears when stock is added or corrected upward.
    if (numeric && t.qty_delta > 0) status = null;
    if (t.kind === 'discard' && (!numeric || qty <= 0)) discarded = true;
    closedAt = t.created_at;
  }
  const open = txs.length > 0 && !discarded && (numeric ? qty > 0 : true);
  db.prepare('UPDATE inventory_lots SET qty = ?, status = ?, location = ?, spot = ?, closed_at = ? WHERE id = ?')
    .run(numeric ? qty : null, status, location, spot, open ? null : (closedAt ?? now()), lotId);
  return getLot(db, lotId);
}

export function getLot(db, lotId) {
  return db.prepare(`${LOT_SELECT} WHERE l.id = ?`).get(lotId);
}

const LOT_SELECT = `
  SELECT l.*, COALESCE(i.name, p.name) AS name,
         COALESCE(i.audience, 'kids') AS audience,
         i.category AS ingredient_category, p.category AS prepared_category, p.ready
  FROM inventory_lots l
  LEFT JOIN ingredients i ON i.id = l.ingredient_id
  LEFT JOIN prepared_foods p ON p.id = l.prepared_food_id`;

/** Open lots, optionally filtered. */
export function listLots(db, { location, kind, audience, includeClosed = false } = {}) {
  const where = [];
  const args = [];
  if (!includeClosed) where.push('l.closed_at IS NULL');
  if (location) { where.push('l.location = ?'); args.push(location); }
  if (kind) { where.push('l.kind = ?'); args.push(kind); }
  if (audience) { where.push("COALESCE(i.audience, 'kids') = ?"); args.push(audience); }
  return db.prepare(`${LOT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY COALESCE(l.expiry_date, l.est_use_by, '9999-12-31'), l.created_at`).all(...args);
}

export function history(db, lotId) {
  return db.prepare(`
    SELECT t.*, EXISTS (SELECT 1 FROM inventory_transactions u WHERE u.reverses_id = t.id) AS undone
    FROM inventory_transactions t WHERE t.lot_id = ? ORDER BY t.id DESC`).all(lotId);
}

/**
 * Per-ingredient stock for the iPad: open lots summed, compared with min_stock.
 * low = below min_stock, or a status lot marked 부족/없음. Ingredients with no open lot
 * but a min_stock are listed as empty (qty 0) so they are not silently forgotten.
 */
export function stockOverview(db) {
  const rows = db.prepare(`
    SELECT i.id, i.name, i.category, i.measure, i.unit_label, i.storage, i.audience, i.min_stock,
           SUM(l.qty) AS qty, COUNT(l.id) AS lots,
           GROUP_CONCAT(DISTINCT l.status) AS statuses, GROUP_CONCAT(DISTINCT l.location) AS locations
    FROM ingredients i
    LEFT JOIN inventory_lots l ON l.ingredient_id = i.id AND l.closed_at IS NULL
    WHERE i.archived_at IS NULL
    GROUP BY i.id ORDER BY i.category, i.name`).all();
  return rows.filter(r => r.lots > 0 || r.min_stock != null).map(r => {
    const numeric = NUMERIC.has(r.measure);
    const statuses = r.statuses ? r.statuses.split(',') : [];
    const qty = numeric ? round(r.qty ?? 0) : null;
    const status = numeric ? null : (r.lots ? (statuses.includes('있음') ? '있음' : statuses.includes(LOW) ? LOW : '없음') : '없음');
    const low = numeric
      ? (r.lots === 0 || (r.min_stock != null && qty < r.min_stock) || statuses.includes(LOW))
      : status !== '있음';
    return { ...r, qty, status, statuses: undefined, locations: r.locations ? r.locations.split(',') : [], low };
  });
}

/** Open lots whose date is near (표시 기한 or 예상), soonest first. */
export function dueSoon(db, { today = seoulDay(), withinDays = 3 } = {}) {
  const until = addDays(today, withinDays);
  return listLots(db).filter(l => {
    const due = l.expiry_date ?? l.est_use_by;
    return due && due <= until;
  }).map(l => ({ ...l, due: l.expiry_date ?? l.est_use_by, due_is_estimate: !l.expiry_date }));
}

/** Latest transactions across all lots, for the "최근 기록" list and undo. */
export function recentTransactions(db, { limit = 30 } = {}) {
  return db.prepare(`
    SELECT t.*, COALESCE(i.name, p.name) AS name, l.measure, l.unit_label,
           EXISTS (SELECT 1 FROM inventory_transactions u WHERE u.reverses_id = t.id) AS undone
    FROM inventory_transactions t
    JOIN inventory_lots l ON l.id = t.lot_id
    LEFT JOIN ingredients i ON i.id = l.ingredient_id
    LEFT JOIN prepared_foods p ON p.id = l.prepared_food_id
    ORDER BY t.id DESC LIMIT ?`).all(Math.min(Math.max(Number(limit) || 30, 1), 200));
}
