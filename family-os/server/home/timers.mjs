// Kitchen timers: ones started on the screen (stored) and Google Home / Nest timers read
// from Home Assistant's "Google Home" integration (sensor.<device>_timers, polled).
import { need } from '../core/errors.mjs';

export const RING_LIMIT_MS = 10 * 60_000;      // a ringing screen timer stops by itself after 10 min

/** Start a screen timer. */
export function startTimer(db, { label, seconds, actor }, now = Date.now()) {
  const s = Math.round(Number(seconds));
  need(Number.isFinite(s) && s >= 1 && s <= 86400, '타이머는 1초부터 24시간까지 맞출 수 있어요.');
  const name = label == null ? null : String(label).trim().slice(0, 30) || null;
  const { lastInsertRowid } = db.prepare(`INSERT INTO kitchen_timers (label, seconds, started_at, ends_at, actor)
    VALUES (?, ?, ?, ?, ?)`).run(name, s, now, now + s * 1000, actor ?? null);
  return getTimer(db, Number(lastInsertRowid), now);
}

/** Cancel a running timer, or silence a ringing one. */
export function endTimer(db, id, now = Date.now()) {
  const t = db.prepare('SELECT * FROM kitchen_timers WHERE id = ?').get(id);
  need(t, '타이머를 찾을 수 없어요.', 404);
  need(t.ended_at == null, '이미 끝난 타이머예요.', 409);
  const reason = t.ends_at <= now ? 'done' : 'cancelled';
  db.prepare('UPDATE kitchen_timers SET ended_at = ?, end_reason = ? WHERE id = ?').run(now, reason, id);
  return { ...shape(t, now), status: reason };
}

function shape(t, now) {
  return {
    id: t.id, source: 'screen', label: t.label, seconds: t.seconds, ends_at: t.ends_at,
    status: t.ends_at <= now ? 'ringing' : 'running',
  };
}

const getTimer = (db, id, now) => shape(db.prepare('SELECT * FROM kitchen_timers WHERE id = ?').get(id), now);

/** Open screen timers. Ones that have rung for RING_LIMIT_MS are closed here. */
export function listTimers(db, now = Date.now()) {
  db.prepare(`UPDATE kitchen_timers SET ended_at = ends_at + ?, end_reason = 'done'
    WHERE ended_at IS NULL AND ends_at + ? <= ?`).run(RING_LIMIT_MS, RING_LIMIT_MS, now);
  return db.prepare('SELECT * FROM kitchen_timers WHERE ended_at IS NULL ORDER BY ends_at').all().map(t => shape(t, now));
}

const hms = s => {
  if (s == null) return null;
  const m = /^(?:(\d+) days?, )?(\d+):(\d{2}):(\d{2})$/.exec(String(s));
  return m ? (+(m[1] ?? 0)) * 86400 + (+m[2]) * 3600 + (+m[3]) * 60 + (+m[4]) : null;
};

/** One HA timers-sensor state → our timer objects. Unknown-status timers are left out. */
export function googleTimersFromState(state) {
  const a = state?.attributes ?? {};
  const device = String(a.friendly_name ?? state?.entity_id ?? '').replace(/\s*(timers|타이머)$/i, '').trim();
  return (Array.isArray(a.timers) ? a.timers : [])
    .filter(t => ['set', 'ringing', 'paused'].includes(t.status))
    .map(t => ({
      id: t.timer_id, source: 'google', device, entity_id: state.entity_id,
      label: t.label || null, seconds: hms(t.duration),
      ends_at: t.fire_time != null ? Math.round(Number(t.fire_time) * 1000) : null,
      remaining_s: t.status === 'paused' ? hms(t.remaining) : null,
      status: t.status === 'set' ? 'running' : t.status,
    }));
}

/**
 * Poll HA for Google timers. `entities` from config, or every sensor.*_timers that has a
 * `timers` attribute (re-discovered each minute, so a newly added speaker shows up).
 */
export function createGoogleTimers({ ha, entities = null, intervalMs = 2000, onChange = () => {}, log = console }) {
  let snapshot = { timers: [], status: ha ? 'starting' : 'off', error: null, entities: [] };
  let known = entities;
  let discoveredAt = 0;
  let last = '';
  let timer = null;
  let failures = 0;

  async function discover(now) {
    if (entities) return entities;
    if (known && now - discoveredAt < 60_000) return known;
    const all = await ha.states();
    known = all.filter(s => /^sensor\..+_timers$/.test(s.entity_id) && 'timers' in (s.attributes ?? {})).map(s => s.entity_id);
    discoveredAt = now;
    return known;
  }

  async function tick() {
    const now = Date.now();
    try {
      const ids = await discover(now);
      const states = await Promise.all(ids.map(id => ha.state(id).catch(() => null)));
      const timers = states.filter(Boolean).flatMap(googleTimersFromState)
        .sort((a, b) => (a.ends_at ?? Infinity) - (b.ends_at ?? Infinity));
      snapshot = { timers, status: ids.length ? 'ok' : 'no_entities', error: null, entities: ids };
      failures = 0;
    } catch (failure) {
      failures += 1;
      // Keep the last timers briefly; after a few failures show the problem instead of stale data.
      if (failures >= 3) snapshot = { ...snapshot, timers: [], status: 'error', error: failure.message };
      if (failures === 3) log.warn?.(`Google timers: ${failure.message}`);
    }
    const key = JSON.stringify([snapshot.status, snapshot.timers]);
    if (key !== last) { last = key; onChange(snapshot); }
  }

  return {
    get: () => snapshot,
    tick,
    start() {
      if (!ha || timer) return this;
      const loop = async () => { await tick(); timer = setTimeout(loop, intervalMs); timer.unref?.(); };
      loop();
      return this;
    },
    stop() { clearTimeout(timer); timer = null; },
  };
}
