// Parents' calendars from Google Calendar "secret address in iCal format" (read-only).
// The secret URLs live in files outside the repo (family.json → calendars[].url_file) and are
// never logged or sent to the browser. Supports the recurrence rules Google Calendar writes:
// DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, COUNT, UNTIL, BYDAY (with ordinals), BYMONTHDAY,
// BYMONTH, plus EXDATE, RECURRENCE-ID overrides and cancelled instances.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const SEOUL = 'Asia/Seoul';
const DAY_MS = 86_400_000;
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// ---------- time helpers ----------
const zoneOk = new Map();
function zone(tz) {
  if (!tz) return SEOUL;
  if (!zoneOk.has(tz)) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); zoneOk.set(tz, true); } catch { zoneOk.set(tz, false); }
  }
  return zoneOk.get(tz) ? tz : SEOUL;  // e.g. Windows zone names: assume Korea
}
const fmts = new Map();
function offsetAt(ms, tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const p = Object.fromEntries(fmts.get(tz).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
/** Wall-clock time in tz → epoch ms. */
export function zonedToUtc(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm, ss] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm, ss);
  const first = guess - offsetAt(guess, tz);
  return guess - offsetAt(first, tz);
}
/** Epoch ms → YYYY-MM-DD in tz. */
export const dayIn = (ms, tz = SEOUL) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ms));
const addDay = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
const ymd = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// ---------- parsing ----------
function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
const unescape = v => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

function parseLine(line) {
  const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  if (colon < 0) return null;
  const [name, ...params] = line.slice(0, colon).split(';');
  return { name: name.toUpperCase(), params: Object.fromEntries(params.map(p => { const i = p.indexOf('='); return [p.slice(0, i).toUpperCase(), p.slice(i + 1).replace(/^"|"$/g, '')]; })), value: line.slice(colon + 1) };
}

/** A DATE or DATE-TIME value → { date, time|null, utc: bool, tz }. */
function parseWhen(value, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4] || params.VALUE === 'DATE') return { date, time: null };
  const time = `${m[4]}:${m[5]}:${m[6]}`;
  return m[7] ? { date, time, tz: 'UTC' } : { date, time, tz: zone(params.TZID) };
}
const instant = w => w.time == null ? null : (w.tz === 'UTC' ? Date.parse(`${w.date}T${w.time}Z`) : zonedToUtc(w.date, w.time, w.tz));
/** Key that identifies an occurrence regardless of how EXDATE/RECURRENCE-ID spell its time. */
const occKey = w => w.time == null ? w.date : String(instant(w));

function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const ms = (((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 24 + +(m[4] ?? 0)) * 60 + +(m[5] ?? 0)) * 60_000 + +(m[6] ?? 0) * 1000;
  return m[1] === '-' ? -ms : ms;
}

export function parseIcs(text) {
  const events = [];
  let cur = null;
  for (const raw of unfold(text)) {
    if (raw === 'BEGIN:VEVENT') { cur = { exdates: new Set() }; continue; }
    if (raw === 'END:VEVENT') { if (cur?.start) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const l = parseLine(raw);
    if (!l) continue;
    switch (l.name) {
      case 'UID': cur.uid = l.value; break;
      case 'SUMMARY': cur.summary = unescape(l.value); break;
      case 'LOCATION': cur.location = unescape(l.value); break;
      case 'STATUS': cur.status = l.value.toUpperCase(); break;
      case 'DTSTART': cur.start = parseWhen(l.value, l.params); break;
      case 'DTEND': cur.end = parseWhen(l.value, l.params); break;
      case 'DURATION': cur.duration = parseDuration(l.value); break;
      case 'RRULE': cur.rrule = Object.fromEntries(l.value.split(';').map(p => p.split('=')).map(([k, v]) => [k.toUpperCase(), v])); break;
      case 'EXDATE': for (const v of l.value.split(',')) { const w = parseWhen(v, l.params); if (w) cur.exdates.add(occKey(w)); } break;
      case 'RECURRENCE-ID': cur.recurrenceId = parseWhen(l.value, l.params); break;
    }
  }
  return events;
}

// ---------- recurrence ----------
function* candidateDays(rule, start) {
  const freq = rule.FREQ;
  const interval = Math.max(1, Number(rule.INTERVAL || 1));
  const [sy, sm] = start.split('-').map(Number);
  const byDay = rule.BYDAY ? rule.BYDAY.split(',').map(s => { const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(s); return m && { n: m[1] ? +m[1] : null, wd: WD.indexOf(m[2]) }; }).filter(Boolean) : null;
  const byMonthDay = rule.BYMONTHDAY ? rule.BYMONTHDAY.split(',').map(Number) : null;
  const byMonth = rule.BYMONTH ? rule.BYMONTH.split(',').map(Number) : null;

  const monthDays = (y, m) => {
    const dim = daysInMonth(y, m);
    let days;
    if (byMonthDay) days = byMonthDay.map(d => d < 0 ? dim + d + 1 : d).filter(d => d >= 1 && d <= dim);
    else if (byDay) {
      days = [];
      for (const { n, wd } of byDay) {
        const all = [];
        for (let d = 1; d <= dim; d++) if (weekday(ymd(y, m, d)) === wd) all.push(d);
        if (n == null) days.push(...all); else { const pick = n > 0 ? all[n - 1] : all[all.length + n]; if (pick) days.push(pick); }
      }
    } else days = [+start.slice(8, 10)].filter(d => d <= dim);
    return [...new Set(days)].sort((a, b) => a - b).map(d => ymd(y, m, d));
  };

  for (let i = 0; i < 5000; i++) {
    if (freq === 'DAILY') {
      const d = addDay(start, i * interval);
      if (!byMonth || byMonth.includes(+d.slice(5, 7))) yield [d];
    } else if (freq === 'WEEKLY') {
      const weekStart = addDay(start, -((weekday(start) + 6) % 7) + i * 7 * interval); // Monday
      const wds = byDay ? byDay.map(b => b.wd) : [weekday(start)];
      yield wds.map(wd => addDay(weekStart, (wd + 6) % 7)).sort();
    } else if (freq === 'MONTHLY') {
      const t = sm - 1 + i * interval;
      yield monthDays(sy + Math.floor(t / 12), (t % 12) + 1);
    } else if (freq === 'YEARLY') {
      const y = sy + i * interval;
      const months = byMonth ?? [sm];
      yield months.flatMap(m => (byDay || byMonthDay) ? monthDays(y, m) : [ymd(y, m, +start.slice(8, 10))].filter(d => +d.slice(8, 10) <= daysInMonth(y, m)));
    } else return;
  }
}

/** Occurrence start dates (event's own wall-clock day) from DTSTART until `untilDay`. */
function occurrenceDays(ev, untilDay) {
  const rule = ev.rrule;
  const start = ev.start.date;
  if (!rule) return [start];
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  let until = null;
  if (rule.UNTIL) {
    const u = parseWhen(rule.UNTIL, {});
    until = u && (u.time == null ? u.date : dayIn(instant(u), ev.start.tz && ev.start.tz !== 'UTC' ? ev.start.tz : SEOUL));
  }
  const out = [];
  let n = 0;
  for (const days of candidateDays(rule, start)) {
    for (const d of days) {
      if (d < start) continue;
      if (until && d > until) return out;
      if (++n > count) return out;
      out.push(d);
    }
    if (days.length && days[days.length - 1] > untilDay) break;
  }
  return out;
}

/** Expand events into instances overlapping [fromDay, toDay] (inclusive, Seoul days). */
export function expandEvents(events, fromDay, toDay) {
  const overrides = new Map();
  for (const ev of events) if (ev.recurrenceId) overrides.set(`${ev.uid}|${occKey(ev.recurrenceId)}`, ev);
  const out = [];
  const push = (ev, start) => {
    if (ev.status === 'CANCELLED') return;
    if (start.time == null) {
      const endDay = ev.end?.time == null && ev.end ? ev.end.date : null;
      const len = endDay ? Math.max(1, Math.round((Date.parse(endDay) - Date.parse(ev.start.date)) / DAY_MS)) : Math.max(1, Math.round((ev.duration ?? DAY_MS) / DAY_MS));
      const last = addDay(start.date, len - 1);
      if (last < fromDay || start.date > toDay) return;
      out.push({ uid: ev.uid, title: ev.summary || '(제목 없음)', location: ev.location || null, all_day: true, start_day: start.date, end_day: last });
    } else {
      const s = instant(start);
      const len = ev.end ? instant(ev.end) - instant(ev.start) : (ev.duration ?? 0);
      const e = s + Math.max(0, len);
      if (dayIn(e - (len > 0 ? 1 : 0)) < fromDay || dayIn(s) > toDay) return;
      out.push({ uid: ev.uid, title: ev.summary || '(제목 없음)', location: ev.location || null, all_day: false, start: s, end: e, start_day: dayIn(s), end_day: dayIn(Math.max(s, e - 1)) });
    }
  };
  for (const ev of events) {
    if (ev.recurrenceId) { push(ev, ev.start); continue; }
    if (!ev.rrule) { push(ev, ev.start); continue; }
    for (const d of occurrenceDays(ev, addDay(toDay, 1))) {
      const occ = { ...ev.start, date: d };
      const key = occKey(occ);
      if (ev.exdates.has(key) || overrides.has(`${ev.uid}|${key}`)) continue;
      push(ev, occ);
    }
  }
  return out.sort((a, b) => (a.start_day.localeCompare(b.start_day)) || (b.all_day - a.all_day) || ((a.start ?? 0) - (b.start ?? 0)));
}

// ---------- fetching ----------
const expandHome = p => p.startsWith('~/') ? homedir() + p.slice(1) : p;
export function readCalendarUrl(file) {
  const url = readFileSync(expandHome(file), 'utf8').trim().replace(/^webcal:\/\//i, 'https://');
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error('캘린더 주소는 https:// 로 시작해야 해요.');
  return url;
}

/**
 * calendars: [{ name: '엄마', color: '#c0392b', url_file: '~/.config/family-os/calendar-mom.url' }]
 * Each is fetched at most every refreshMs; a failed fetch keeps the last good copy for 6 hours.
 */
export function createCalendars({ calendars = [], fetchImpl = fetch, refreshMs = 10 * 60_000, log = console }) {
  const state = new Map(calendars.map(c => [c.name, { events: null, at: 0, ok_at: 0, error: null, pending: null }]));

  async function refresh(c) {
    const s = state.get(c.name);
    try {
      const res = await fetchImpl(readCalendarUrl(c.url_file), { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`캘린더 응답 오류(${res.status})`);
      const text = await res.text();
      if (!text.includes('BEGIN:VCALENDAR')) throw new Error('캘린더 형식이 아니에요. 비공개 iCal 주소인지 확인해 주세요.');
      Object.assign(s, { events: parseIcs(text), ok_at: Date.now(), error: null });
    } catch (failure) {
      // Never include the URL: it is a secret.
      const message = failure.code === 'ENOENT' ? '주소 파일이 없어요.' : failure.name === 'TimeoutError' ? '응답이 늦어요.' : failure.message;
      if (s.error !== message) log.warn?.(`Calendar ${c.name}: ${message}`);
      s.error = message;
      if (Date.now() - s.ok_at > 6 * 3600_000) s.events = null;
    } finally {
      s.at = Date.now();
    }
  }

  return {
    configured: calendars.length > 0,
    async agenda(fromDay, toDay) {
      await Promise.all(calendars.map(c => {
        const s = state.get(c.name);
        if (Date.now() - s.at >= refreshMs || s.events == null && Date.now() - s.at > 60_000) s.pending ??= refresh(c).finally(() => { s.pending = null; });
        // Answer from cache when we have one; wait only on the very first fetch.
        return s.events == null && s.at === 0 ? s.pending : null;
      }));
      const events = [];
      const status = calendars.map(c => {
        const s = state.get(c.name);
        if (s.events) for (const e of expandEvents(s.events, fromDay, toDay)) events.push({ ...e, who: c.name, color: c.color || null });
        return { name: c.name, color: c.color || null, ok: !!s.events, error: s.error, updated_at: s.ok_at || null };
      });
      events.sort((a, b) => a.start_day.localeCompare(b.start_day) || (b.all_day - a.all_day) || ((a.start ?? 0) - (b.start ?? 0)));
      return { calendars: status, events };
    },
  };
}
