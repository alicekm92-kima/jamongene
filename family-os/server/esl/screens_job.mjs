// Send the 4.2" screens to HA's ble_esl.write_guarded — only when the content changed, one label
// at a time, so the labels' batteries last. Runs inside the server (inventory changes refresh the
// kids' fridge label) and from scripts/esl-screens.mjs (manual, dry run).
import { createHash } from 'node:crypto';
import { addDays } from '../core/time.mjs';
import { kidsMenuDay } from '../home/home.mjs';
import { listKids } from '../kids/menu.mjs';
import { ALLERGIES } from '../kids/risk.mjs';
import { kidsFood } from '../pantry/prepared.mjs';
import { doorPayload, kidsPayload, menuModel, prepPayload } from './screens.mjs';
import { assertEslTarget } from './target.mjs';

export const SCREENS = {
  fridge_prep: { label: '냉장고① 내일 준비', times: ['00:05', '12:00', '18:00', '21:00'] },
  fridge_kids: { label: '냉장고② 아이 먹거리', times: ['00:05'] },          // plus every inventory change
  door: { label: '현관 외출 점검', times: ['05:30', '07:30', '12:00', '20:00'] },
};
// Which data changes affect which screen.
const TOPICS = { inventory: ['fridge_kids'], prepared: ['fridge_kids', 'fridge_prep'], ingredients: ['fridge_kids'], menu: ['fridge_prep', 'door'] };

const stateKey = name => `esl.${name}`;
const loadState = (db, name) => JSON.parse(db.prepare('SELECT value FROM system_settings WHERE key = ?').get(stateKey(name))?.value ?? '{}');
const saveState = (db, name, v) => db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  .run(stateKey(name), JSON.stringify(v));

export const seoulNow = (ms = Date.now()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' })
  .format(new Date(ms)).replace(' ', 'T');

function alertKids(db) {
  return listKids(db).filter(k => k.menu_alert && k.allergies.length)
    .map(k => ({ id: k.id, name: k.name, allergy: k.allergies.map(a => ALLERGIES[a]?.label ?? a).join('·') }));
}

/** Build one screen's payload. getWeather(day) resolves to the forecast or null. */
export async function buildScreen(db, name, { nowSeoul, getWeather }) {
  const today = nowSeoul.slice(0, 10), hour = Number(nowSeoul.slice(11, 13));
  const updated = nowSeoul.slice(11, 16);
  const food = kidsFood(db, today);
  if (name === 'fridge_kids') return { day: today, payload: kidsPayload(food, updated) };
  const day = name === 'fridge_prep' ? addDays(today, 1) : hour < 12 ? today : addDays(today, 1);
  const weather = await getWeather(day).catch(() => null);
  const menu = menuModel({ day, menuKids: kidsMenuDay(db, day), alertKids: alertKids(db), kidsFood: food });
  const payload = name === 'fridge_prep' ? prepPayload({ day, weather, menu }, updated) : doorPayload({ day, today, weather, menu }, updated);
  return { day, payload, weather_ok: !!weather, menu: menu.status };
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
