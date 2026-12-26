// Send the 4.2" screens to HA's ble_esl.write_guarded — only when the content changed, one label
// at a time, so the labels' batteries last. Runs inside the server (inventory changes refresh the
// kids' fridge label) and from scripts/esl-screens.mjs (manual, dry run).
import { createHash } from 'node:crypto';
import { addDays } from '../core/time.mjs';
import { kidsMenuDay } from '../home/home.mjs';
import { listKids } from '../kids/menu.mjs';
import { eventsBetween, hasEventSheet, nextBirthday } from '../kids/events.mjs';
import { ALLERGIES } from '../kids/risk.mjs';
import { kidsFood } from '../pantry/prepared.mjs';
import { doorPayload, kidsPayload, menuModel, prepPayload, upcomingRows } from './screens.mjs';
import { assertEslTarget } from './target.mjs';

export const SCREENS = {
  fridge_prep: { label: '냉장고① 내일 준비', times: ['00:05', '12:00', '18:00', '21:00'] },
  fridge_kids: { label: '냉장고② 아이 먹거리', times: ['00:05'] },          // plus every inventory change
  door: { label: '현관 외출 점검', times: ['05:30', '07:30', '12:00', '20:00'] },
};
// Which data changes affect which screen.
const TOPICS = { inventory: ['fridge_kids'], prepared: ['fridge_kids', 'fridge_prep'], ingredients: ['fridge_kids'], menu: ['fridge_prep', 'door'], events: ['fridge_prep', 'door'] };

const stateKey = name => `esl.${name}`;
const loadState = (db, name) => JSON.parse(db.prepare('SELECT value FROM system_settings WHERE key = ?').get(stateKey(name))?.value ?? '{}');
const saveState = (db, name, v) => db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  .run(stateKey(name), JSON.stringify(v));

export const seoulNow = (ms = Date.now()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' })
  .format(new Date(ms)).replace(' ', 'T');

// "김진솔" → "진솔": the family calls the kids by their given names.
const given = name => (/^[가-힣]{3}$/.test(name) ? name.slice(1) : name);
function alertKids(db) {
  return listKids(db).filter(k => k.menu_alert && k.allergies.length)
    .map(k => ({ id: k.id, name: given(k.name), allergy: k.allergies.map(a => ALLERGIES[a]?.label ?? a).join('·') }));
}
const centers = db => [...new Set(listKids(db).map(k => k.center_id).filter(Boolean))];
const hasMenuSheet = (db, month) => !!db.prepare('SELECT 1 FROM menu_months WHERE month = ?').get(month);
const dow = day => new Date(`${day}T00:00:00Z`).getUTCDay();
// Fixed-date public holidays: closed even before that month's sheets are posted (lunar ones come from the sheets).
const FIXED_HOLIDAYS = new Set(['01-01', '03-01', '05-05', '06-06', '08-15', '10-03', '10-09', '12-25']);

/**
 * The next `n` days the daycare runs, from `from`: a day with menu items on the sheet that is not
 * closed and not a closure on the event sheet. Weekends never (Saturday care is not used, even when
 * the sheet has a menu); without a menu sheet for the month, weekdays are listed as "no sheet yet".
 */
export function upcomingDaycareDays(db, from, n = 3, maxDays = 21) {
  const out = [];
  for (let i = 0; i < maxDays && out.length < n; i++) {
    const day = addDays(from, i);
    if (dow(day) === 0 || dow(day) === 6) continue;
    if (!hasMenuSheet(db, day.slice(0, 7)) && FIXED_HOLIDAYS.has(day.slice(5))) continue;
    const events = centers(db).flatMap(c => eventsBetween(db, c, day, day));
    const menuKids = kidsMenuDay(db, day);
    if (menuKids.length) {
      // The menu sheet decides: meals planned means the daycare is open, whatever the event sheet
      // calls the day (e.g. a teacher-vacation week); its note is shown as an event instead.
      if (menuKids.every(k => k.closed)) continue;
      if (menuKids.every(k => !k.items.length && !k.unreadable)) continue;
      out.push({ day, menuKids, events: events.map(e => (e.kind === 'closed' ? { ...e, kind: 'event' } : e)) });
    } else if (!hasMenuSheet(db, day.slice(0, 7)) && !events.some(e => e.kind === 'closed')) {
      out.push({ day, menuKids: [], events, noSheet: true });
    }
  }
  return out;
}

/** Build one screen's payload. getWeather(day) resolves to the forecast or null. */
export async function buildScreen(db, name, { nowSeoul, getWeather }) {
  const today = nowSeoul.slice(0, 10), hour = Number(nowSeoul.slice(11, 13));
  const updated = nowSeoul.slice(11, 16);
  const food = kidsFood(db, today);
  if (name === 'fridge_kids') return { day: today, payload: kidsPayload(food, updated) };
  const kids = alertKids(db);
  if (name === 'fridge_prep') {
    const day = addDays(today, 1);
    const weather = await getWeather(day).catch(() => null);
    const days = upcomingDaycareDays(db, day, 3);
    const rows = upcomingRows({ days, alertKids: kids, kidsFood: food });
    const cs = centers(db);
    const birthday = cs.map(c => nextBirthday(db, c, day)).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
    const birthdayKnown = cs.some(c => hasEventSheet(db, c, day.slice(0, 7)));
    const next = addDays(`${day.slice(0, 7)}-01`, 32).slice(0, 7);
    const waitingMonth = !birthday && !cs.some(c => hasEventSheet(db, c, next)) ? `${Number(next.slice(5))}월` : null;
    const payload = prepPayload({ day, weather, rows, birthday, birthdayKnown, waitingMonth }, updated);
    return { day, payload, weather_ok: !!weather, menu: rows.map(r => `${r.day}:${r.status}`).join(','), birthday: birthday?.date ?? null };
  }
  const day = hour < 12 ? today : addDays(today, 1);
  const weather = await getWeather(day).catch(() => null);
  const open = upcomingDaycareDays(db, day, 1, 1).length > 0;
  const menu = menuModel({ day, menuKids: kidsMenuDay(db, day), alertKids: kids, kidsFood: food, open });
  const birthday = centers(db).some(c => eventsBetween(db, c, day, day).some(e => e.kind === 'birthday'));
  const payload = doorPayload({ day, today, weather, menu, birthday }, updated);
  return { day, payload, weather_ok: !!weather, menu: menu.status, birthday };
}

/**
 * Returns { status: 'written' | 'unchanged' | 'preview' | 'skipped', ... }. Throws when HA refuses.
 */
export async function runScreen(db, name, { ha, entityId, nowSeoul, getWeather, dryRun = false, force = false, log = () => {} }) {
  if (!SCREENS[name]) throw new Error(`알 수 없는 화면: ${name}`);
  assertEslTarget(entityId, SCREENS[name].label, `esl.${name}.entity_id`);
  const built = await buildScreen(db, name, { nowSeoul, getWeather });
  const state = loadState(db, name);
  // The update time changes every run; compare the content without it.
  const hash = createHash('sha256').update(JSON.stringify(built.payload.slice(0, -1))).digest('hex');
  if (!force && !dryRun && state.hash === hash) return { status: 'unchanged', ...built };

  const result = await ha.callService('ble_esl', 'write_guarded', {
    entity_id: entityId, payload: built.payload, background: 'white', dry_run: dryRun, debounce_override_ms: 0,
  }, { response: true });
  const outcome = Object.values(result?.service_response ?? result ?? {})[0];
  log(`${name} HA 응답: ${JSON.stringify(outcome)}`);
  if (dryRun) return { status: 'preview', outcome, ...built };
  const sent = outcome && !['failed', 'error'].includes(outcome.outcome ?? outcome.status);
  if (!sent) throw new Error(`${SCREENS[name].label} 전송 실패: ${JSON.stringify(outcome)}`);
  saveState(db, name, { hash, day: built.day, written_at: nowSeoul });
  return { status: 'written', outcome, ...built };
}

/**
 * In-server scheduler: fixed times per screen, data changes (debounced), and one check at start.
 * Writes run one at a time; a failure is logged and retried at the next trigger.
 */
export function createEslScreens({ db, ha, config = {}, getWeather, log = console.log, debounceMs = 90_000, now = () => Date.now() }) {
  const targets = Object.fromEntries(Object.keys(SCREENS).map(n => [n, config[n]?.entity_id]).filter(([, id]) => id));
  const names = Object.keys(targets);
  let chain = Promise.resolve();
  const timers = new Map();
  let tick = null, lastMinute = '';

  const refresh = (name, opts = {}) => (chain = chain.then(async () => {
    try {
      const res = await runScreen(db, name, { ha, entityId: targets[name], nowSeoul: seoulNow(now()), getWeather, log, ...opts });
      if (res.status !== 'unchanged') log(`ESL ${name}: ${res.status}`);
      return res;
    } catch (failure) {
      log(`ESL ${name} 실패: ${failure.message}`);
      return { status: 'failed', error: failure.message };
    }
  }));

  return {
    names,
    refresh,
    /** Called with every data-change topic. */
    notify(topic) {
      for (const name of TOPICS[topic] ?? []) {
        if (!targets[name]) continue;
        clearTimeout(timers.get(name));
        timers.set(name, setTimeout(() => { timers.delete(name); refresh(name); }, debounceMs));
      }
    },
    start() {
      if (!ha || !names.length) return;
      setTimeout(() => names.forEach(n => refresh(n)), 30_000).unref?.();
      tick = setInterval(() => {
        const minute = seoulNow(now()).slice(11, 16);
        if (minute === lastMinute) return;
        lastMinute = minute;
        for (const n of names) if (SCREENS[n].times.includes(minute)) refresh(n);
      }, 20_000);
      tick.unref?.();
    },
    stop() { clearInterval(tick); for (const t of timers.values()) clearTimeout(t); timers.clear(); },
    idle: () => chain,
  };
}
