// Kitchen home screen: one call that gathers what the kitchen iPad shows.
import { pantryBoard } from '../pantry/board.mjs';
import { addDays, seoulDay } from '../core/time.mjs';
import { fetchDayWeather } from '../core/weather.mjs';
import { dueSoon } from '../pantry/inventory.mjs';
import { kidsFood } from '../pantry/prepared.mjs';
import { getMonth, listKids, SLOT_LABEL } from '../kids/menu.mjs';
import { listTimers } from './timers.mjs';
import { choresNow, familyNotes, medsToday } from './household.mjs';
import { loadDigest } from './digest.mjs';
import { buildNotes, suppliesFor } from './notes.mjs';
import { nightState } from './night.mjs';

/**
 * A daycare day's menu with each child's flags. "No flag" is shown as no flag, never as safe:
 * the screen says what was flagged and links to the full check page.
 */
export function kidsMenuDay(db, day) {
  const kids = listKids(db).filter(k => k.allergies.length);
  const out = [];
  for (const centerId of new Set(kids.map(k => k.center_id))) {
    const month = getMonth(db, centerId, day.slice(0, 7));
    const d = month?.days.find(x => x.date === day);
    if (!d) continue;
    for (const kid of kids.filter(k => k.center_id === centerId)) {
      const items = Object.entries(d.slots).flatMap(([slot, list]) => list.map(i => {
        const m = i.marks[kid.id];
        const verdict = m?.user_verdict === 'ok' ? null : (m?.user_verdict ?? m?.auto_verdict ?? null);
        return { slot, slot_label: SLOT_LABEL[slot] ?? slot, name: i.name, verdict, confirmed: !!m?.user_verdict };
      }));
      out.push({ child_id: kid.id, child: kid.name, menu_alert: !!kid.menu_alert, center_id: centerId, closed: d.closed, unreadable: d.unreadable || null,
        warning: d.warnings[kid.id] ?? null, items });
    }
  }
  return out;
}

/** Weather cached for 30 minutes per day; a failure keeps the last answer for 3 hours. */
export function createWeatherCache({ latitude, longitude, fetchImpl = fetch } = {}) {
  const cache = new Map();
  return async day => {
    if (latitude == null) return null;
    const hit = cache.get(day);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.value;
    try {
      const value = await fetchDayWeather({ latitude, longitude, day, fetchImpl });
      cache.set(day, { at: Date.now(), value });
      return value;
    } catch {
      return hit && Date.now() - hit.at < 3 * 3600_000 ? hit.value : null;
    }
  };
}

export async function homeSnapshot({ db, googleTimers, calendars, weather, noteKeywords, nightMode = null, now = Date.now() }) {
  const today = seoulDay(new Date(now));
  const tomorrow = addDays(today, 1);
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', hour: 'numeric', hourCycle: 'h23' }).format(new Date(now)));
  const menuDay = hour >= 15 ? tomorrow : today;   // after daycare pickup, show tomorrow's menu
  const prepDay = menuDay;   // 전달사항·준비물 are for the next daycare morning
  const [wxToday, wxPrep, agenda] = await Promise.all([
    weather ? weather(today).catch(() => null) : null,
    weather && prepDay !== today ? weather(prepDay).catch(() => null) : null,
    calendars?.configured ? calendars.agenda(today, tomorrow).catch(e => ({ calendars: [], events: [], error: e.message })) : null,
  ]);
  const g = googleTimers?.get() ?? { timers: [], status: 'off' };
  const menuKids = kidsMenuDay(db, menuDay);
  const meds = medsToday(db, today);
  const digest = loadDigest(db);
  const chores = choresNow(db, today);
  const notes = buildNotes(db, { today, hour, prepDay, weather: prepDay === today ? wxToday : wxPrep, meds, digest, menuKids, chores, agenda, now, keywords: noteKeywords });
  return {
    now, today, tomorrow,
    weather: wxToday && { code: wxToday.code, max: wxToday.max, min: wxToday.min, pop: wxToday.pop, pm10: wxToday.pm10, pm25: wxToday.pm25,
      now_temp: wxToday.at(hour)?.temp ?? null, now_code: wxToday.at(hour)?.code ?? null, hour },
    timers: { screen: listTimers(db, now), google: g.timers, google_status: g.status, google_error: g.error ?? null },
    agenda,
    kids: kidsFood(db, today),
    pantry: pantryBoard(db),
    due: dueSoon(db, { today, withinDays: 2 }).slice(0, 8),
    menu: { day: menuDay, kids: menuKids },
    prep_day: prepDay,
    night: nightMode ? nightMode.get() : nightState({ now }),
    notes,
    digest: digest && { at: digest.at, ok: digest.ok, error: digest.error },
    family_notes: familyNotes(db, Date.parse(`${today}T00:00:00+09:00`)),   // Seoul has no DST
    supplies: suppliesFor(db, digest, { today, prepDay }),
    meds,
    chores,
  };
}
