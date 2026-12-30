// Kitchen home lists: medicine doses per child per day, household chores per period, and ticks.
import { UserError, need } from '../core/errors.mjs';
import { addDays, isDay } from '../core/time.mjs';

export const SLOTS = ['morning', 'lunch', 'evening'];
export const SLOT_KO = { morning: '아침', lunch: '점심', evening: '저녁' };
export const PERIODS = ['daily', 'weekly', 'monthly'];
export const PERIOD_KO = { daily: '오늘', weekly: '이번 주', monthly: '이번 달' };

const given = name => (/^[가-힣]{3}$/.test(name) ? name.slice(1) : name);

// ---------- medicine ----------

function medRow(db, m, day) {
  const done = db.prepare('SELECT slot, done_at FROM med_doses WHERE med_id = ? AND date = ?').all(m.id, day);
  return { ...m, slots: JSON.parse(m.slots), daycare: !!m.daycare,
    done: Object.fromEntries(done.map(d => [d.slot, d.done_at])) };
}

/** Every child with the medicine they are taking now (null when not), and today's ticks. */
export function medsToday(db, day) {
  const kids = db.prepare('SELECT id, name FROM kids ORDER BY id').all();
  return kids.map(k => {
    const m = db.prepare('SELECT * FROM meds WHERE child_id = ? AND ended_on IS NULL ORDER BY id DESC LIMIT 1').get(k.id);
    return { child_id: k.id, child: given(k.name), med: m ? medRow(db, m, day) : null };
  });
}

function cleanSlots(slots) {
  need(Array.isArray(slots) && slots.length && slots.every(s => SLOTS.includes(s)), '먹는 때(아침·점심·저녁)를 하나 이상 골라 주세요.');
  return JSON.stringify(SLOTS.filter(s => slots.includes(s)));
}

/** "투약중" on: one open medicine per child. */
export function startMed(db, { child_id, name, slots = SLOTS, daycare = true, actor = 'local' }, day) {
  need(db.prepare('SELECT 1 FROM kids WHERE id = ?').get(child_id), '아이를 찾을 수 없어요.', 404);
  if (db.prepare('SELECT 1 FROM meds WHERE child_id = ? AND ended_on IS NULL').get(child_id)) throw new UserError(409, '이미 투약 중이에요.');
  const label = String(name ?? '').trim().slice(0, 30) || '약';
  const id = db.prepare('INSERT INTO meds (child_id, name, slots, daycare, started_on, actor) VALUES (?, ?, ?, ?, ?, ?)')
    .run(child_id, label, cleanSlots(slots), daycare ? 1 : 0, day, actor).lastInsertRowid;
  return medRow(db, db.prepare('SELECT * FROM meds WHERE id = ?').get(id), day);
}

export function updateMed(db, id, { name, slots, daycare }, day) {
  const m = db.prepare('SELECT * FROM meds WHERE id = ? AND ended_on IS NULL').get(id);
  need(m, '투약 중인 약이 아니에요.', 404);
  db.prepare('UPDATE meds SET name = ?, slots = ?, daycare = ? WHERE id = ?').run(
    name === undefined ? m.name : (String(name).trim().slice(0, 30) || '약'),
    slots === undefined ? m.slots : cleanSlots(slots),
    daycare === undefined ? m.daycare : (daycare ? 1 : 0), id);
  return medRow(db, db.prepare('SELECT * FROM meds WHERE id = ?').get(id), day);
}

/** "투약중" off. */
export function endMed(db, id, day) {
  const r = db.prepare('UPDATE meds SET ended_on = ? WHERE id = ? AND ended_on IS NULL').run(day, id);
  need(r.changes, '투약 중인 약이 아니에요.', 404);
  return { ok: true };
}

/** Tick or untick one dose. */
export function setDose(db, id, { date, slot, done, actor = 'local' }, now = Date.now()) {
  need(isDay(date) && SLOTS.includes(slot), 'date와 slot(morning·lunch·evening)이 필요해요.');
  need(db.prepare('SELECT 1 FROM meds WHERE id = ?').get(id), '약을 찾을 수 없어요.', 404);
  if (done) db.prepare('INSERT OR REPLACE INTO med_doses (med_id, date, slot, done_at, actor) VALUES (?, ?, ?, ?, ?)').run(id, date, slot, now, actor);
  else db.prepare('DELETE FROM med_doses WHERE med_id = ? AND date = ? AND slot = ?').run(id, date, slot);
  return { ok: true };
}

// ---------- chores ----------

const dow = day => new Date(`${day}T00:00:00Z`).getUTCDay();
export function periodKey(period, day) {
  if (period === 'daily') return day;
  if (period === 'weekly') return addDays(day, -((dow(day) + 6) % 7));   // that week's Monday
  return day.slice(0, 7);
}

/** Active chores grouped by period, each with whether it is done in the current period. */
export function choresNow(db, day) {
  const rows = db.prepare('SELECT * FROM chores WHERE active = 1 ORDER BY position, id').all();
  const done = db.prepare('SELECT done_at FROM chore_checks WHERE chore_id = ? AND period_key = ?');
  return PERIODS.map(period => ({
    period, label: PERIOD_KO[period], key: periodKey(period, day),
    items: rows.filter(r => r.period === period).map(r => ({ id: r.id, title: r.title, done_at: done.get(r.id, periodKey(period, day))?.done_at ?? null })),
  }));
}

export function addChore(db, { title, period }) {
  const t = String(title ?? '').trim().slice(0, 40);
  need(t, '할 일을 적어 주세요.');
  need(PERIODS.includes(period), '주기(daily·weekly·monthly)를 골라 주세요.');
  const pos = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM chores WHERE period = ?').get(period).p;
  const id = db.prepare('INSERT INTO chores (title, period, position) VALUES (?, ?, ?)').run(t, period, pos).lastInsertRowid;
  return { id, title: t, period };
}

/** Removing a chore keeps its history (active = 0). */
export function removeChore(db, id) {
  need(db.prepare('UPDATE chores SET active = 0 WHERE id = ? AND active = 1').run(id).changes, '할 일을 찾을 수 없어요.', 404);
  return { ok: true };
}

export function checkChore(db, id, { done, day, actor = 'local' }, now = Date.now()) {
  const c = db.prepare('SELECT * FROM chores WHERE id = ? AND active = 1').get(id);
  need(c, '할 일을 찾을 수 없어요.', 404);
  need(isDay(day), 'day=YYYY-MM-DD가 필요해요.');
  const key = periodKey(c.period, day);
  if (done) db.prepare('INSERT OR REPLACE INTO chore_checks (chore_id, period_key, done_at, actor) VALUES (?, ?, ?, ?)').run(id, key, now, actor);
  else db.prepare('DELETE FROM chore_checks WHERE chore_id = ? AND period_key = ?').run(id, key);
  return { ok: true };
}

// ---------- parents' notes ----------

/** Open notes, and notes ticked today (struck through until the day ends). */
export function familyNotes(db, dayStartMs) {
  return db.prepare(`SELECT id, text, created_at, done_at FROM family_notes
    WHERE removed_at IS NULL AND (done_at IS NULL OR done_at >= ?) ORDER BY created_at`).all(dayStartMs);
}
export function addFamilyNote(db, { text, actor = 'local' }, now = Date.now()) {
  const t = String(text ?? '').trim().slice(0, 80);
  need(t, '전달사항을 적어 주세요.');
  const id = db.prepare('INSERT INTO family_notes (text, created_at, actor) VALUES (?, ?, ?)').run(t, now, actor).lastInsertRowid;
  return { id, text: t };
}
export function setFamilyNote(db, id, { done, removed }, now = Date.now()) {
  need(db.prepare('SELECT 1 FROM family_notes WHERE id = ? AND removed_at IS NULL').get(id), '전달사항을 찾을 수 없어요.', 404);
  if (removed) db.prepare('UPDATE family_notes SET removed_at = ? WHERE id = ?').run(now, id);
  else db.prepare('UPDATE family_notes SET done_at = ? WHERE id = ?').run(done ? now : null, id);
  return { ok: true };
}

// ---------- ticks ----------

export function setCheck(db, key, done, actor = 'local', now = Date.now()) {
  need(typeof key === 'string' && key.length > 0 && key.length <= 200, 'key가 필요해요.');
  if (done) db.prepare('INSERT OR REPLACE INTO home_checks (key, done_at, actor) VALUES (?, ?, ?)').run(key, now, actor);
  else db.prepare('DELETE FROM home_checks WHERE key = ?').run(key);
  return { ok: true };
}
export const checked = (db, key) => !!db.prepare('SELECT 1 FROM home_checks WHERE key = ?').get(key);
