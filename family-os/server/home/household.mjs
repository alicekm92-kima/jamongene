// Kitchen home lists: medicine doses per child per day, household chores (repeating by cycle, one-off to-dos), notes and ticks.
import { UserError, need } from '../core/errors.mjs';
import { addDays, daysBetween, isDay, seoulDay } from '../core/time.mjs';
const todayOf = now => seoulDay(new Date(now));

export const SLOTS = ['morning', 'lunch', 'evening'];
export const SLOT_KO = { morning: '아침', lunch: '점심', evening: '저녁' };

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

/**
 * Repeating chores with days since last done and days left (overdue first; never-recorded last),
 * and open one-off to-dos (a ticked one disappears).
 */
export function choresNow(db, day) {
  const rows = db.prepare('SELECT * FROM chores WHERE removed_at IS NULL ORDER BY created_at, id').all();
  const repeat = rows.filter(r => r.kind === 'repeat').map(r => {
    const since = r.last_done_on ? daysBetween(r.last_done_on, day) : null;
    const left = r.weekday != null ? weekdayLeft(r, day) : since == null ? null : r.interval_days - since;
    return { id: r.id, title: r.title, interval_days: r.interval_days, weekday: r.weekday, every_weeks: r.every_weeks,
      last_done_on: r.last_done_on, since, left,
      done_today: r.last_done_on === day, state: left == null ? 'new' : left < 0 ? 'over' : left <= 1 ? 'soon' : 'ok' };
  }).sort((a, b) => (a.left ?? Infinity) - (b.left ?? Infinity));
  const once = rows.filter(r => r.kind === 'once' && !r.done_at).map(r => ({ id: r.id, title: r.title }));
  return { repeat, once };
}

/**
 * Days until a weekday chore is due. Each date it falls on owns the days around it
 * (Thu–Wed for a weekly Sunday chore), so doing it a little early or late still counts
 * for that date; once done, the next date is what's left. Negative = late this time.
 */
function weekdayLeft(r, day) {
  const period = 7 * (r.every_weeks || 1), half = Math.floor(period / 2);
  const k = Math.max(0, Math.floor((daysBetween(r.anchor_on, day) + half) / period));   // nothing before the first date
  const due = addDays(r.anchor_on, k * period);
  const done = r.last_done_on && daysBetween(addDays(due, -half), r.last_done_on) >= 0;
  return daysBetween(day, done ? addDays(due, period) : due);
}

/** The first date on or after `day` that falls on `weekday` (0 = Sunday). */
export function nextWeekday(day, weekday) {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, (weekday - dow + 7) % 7);
}

function cleanSchedule({ weekday, every_weeks, anchor_on, interval_days }, day) {
  if (weekday == null) return { weekday: null, every_weeks: null, anchor_on: null, interval_days: cleanInterval(interval_days) };
  const w = Number(weekday), n = Number(every_weeks ?? 1);
  need(Number.isInteger(w) && w >= 0 && w <= 6, '요일을 골라 주세요.');
  need(n === 1 || n === 2, '매주 또는 격주만 고를 수 있어요.');
  need(anchor_on == null || (isDay(anchor_on) && new Date(`${anchor_on}T00:00:00Z`).getUTCDay() === w), '시작 날짜가 고른 요일이 아니에요.');
  return { weekday: w, every_weeks: n, anchor_on: anchor_on ?? nextWeekday(day, w), interval_days: 7 * n };
}

function cleanTitle(title) {
  const t = String(title ?? '').trim().slice(0, 40);
  need(t, '할 일을 적어 주세요.');
  return t;
}
function cleanInterval(days) {
  const n = Number(days);
  need(Number.isInteger(n) && n >= 1 && n <= 366, '주기는 1~366일로 적어 주세요.');
  return n;
}

/** kind 'repeat' needs interval_days; last_done_on is optional (when it was last done before). */
export function addChore(db, { title, kind = 'once', interval_days, last_done_on = null, weekday = null, every_weeks, anchor_on }, now = Date.now(), day = todayOf(now)) {
  need(kind === 'repeat' || kind === 'once', 'kind는 repeat 또는 once예요.');
  need(last_done_on == null || isDay(last_done_on), '마지막으로 한 날짜 형식이 맞지 않아요.');
  const t = cleanTitle(title);
  const sc = kind === 'repeat' ? cleanSchedule({ weekday, every_weeks, anchor_on, interval_days }, day) : {};
  const id = db.prepare('INSERT INTO chores (title, kind, interval_days, last_done_on, weekday, every_weeks, anchor_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(t, kind, sc.interval_days ?? null, kind === 'repeat' ? last_done_on : null, sc.weekday ?? null, sc.every_weeks ?? null, sc.anchor_on ?? null, now).lastInsertRowid;
  return { id, title: t, kind };
}

/** weekday (0–6, or null for "every N days"), every_weeks (1|2) and anchor_on change the schedule. */
export function updateChore(db, id, { title, interval_days, last_done_on, weekday, every_weeks, anchor_on }, day = todayOf(Date.now())) {
  const c = db.prepare('SELECT * FROM chores WHERE id = ? AND removed_at IS NULL').get(id);
  need(c, '할 일을 찾을 수 없어요.', 404);
  need(last_done_on === undefined || last_done_on === null || isDay(last_done_on), '마지막으로 한 날짜 형식이 맞지 않아요.');
  let sc = { weekday: c.weekday, every_weeks: c.every_weeks, anchor_on: c.anchor_on, interval_days: c.interval_days };
  if (c.kind === 'repeat' && (weekday !== undefined || interval_days !== undefined || every_weeks !== undefined || anchor_on !== undefined)) {
    const w = weekday !== undefined ? weekday : c.weekday;
    const sameDay = w != null && Number(w) === c.weekday && (every_weeks ?? c.every_weeks) === c.every_weeks;
    sc = cleanSchedule({ weekday: w, every_weeks: every_weeks ?? c.every_weeks, anchor_on: anchor_on ?? (sameDay ? c.anchor_on : undefined),
      interval_days: interval_days ?? c.interval_days }, day);
  }
  db.prepare('UPDATE chores SET title = ?, interval_days = ?, last_done_on = ?, weekday = ?, every_weeks = ?, anchor_on = ? WHERE id = ?').run(
    title === undefined ? c.title : cleanTitle(title), sc.interval_days,
    c.kind === 'repeat' && last_done_on !== undefined ? last_done_on : c.last_done_on, sc.weekday, sc.every_weeks, sc.anchor_on, id);
  return { ok: true };
}

/** Removing keeps the log. */
export function removeChore(db, id, now = Date.now()) {
  need(db.prepare('UPDATE chores SET removed_at = ? WHERE id = ? AND removed_at IS NULL').run(now, id).changes, '할 일을 찾을 수 없어요.', 404);
  return { ok: true };
}

/**
 * done: a repeating chore starts a new cycle today; a one-off disappears.
 * undo: takes back today's tick (a repeating chore goes back to the time before).
 */
export function doneChore(db, id, { day, undo = false, actor = 'local' }, now = Date.now()) {
  const c = db.prepare('SELECT * FROM chores WHERE id = ? AND removed_at IS NULL').get(id);
  need(c, '할 일을 찾을 수 없어요.', 404);
  need(isDay(day), 'day=YYYY-MM-DD가 필요해요.');
  if (undo) {
    db.prepare('DELETE FROM chore_log WHERE chore_id = ? AND done_on = ?').run(id, day);
    const prev = db.prepare('SELECT MAX(done_on) AS d FROM chore_log WHERE chore_id = ?').get(id).d;
    if (c.kind === 'repeat') db.prepare('UPDATE chores SET last_done_on = ? WHERE id = ?').run(c.last_done_on === day ? prev : c.last_done_on, id);
    else db.prepare('UPDATE chores SET done_at = NULL WHERE id = ?').run(id);
    return { ok: true };
  }
  db.prepare('INSERT INTO chore_log (chore_id, done_on, done_at, actor) VALUES (?, ?, ?, ?)').run(id, day, now, actor);
  if (c.kind === 'repeat') db.prepare('UPDATE chores SET last_done_on = ? WHERE id = ?').run(day, id);
  else db.prepare('UPDATE chores SET done_at = ? WHERE id = ?').run(now, id);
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
