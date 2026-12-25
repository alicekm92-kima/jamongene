import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/index.mjs';
import { endTimer, googleTimersFromState, listTimers, startTimer, createGoogleTimers, RING_LIMIT_MS } from '../server/home/timers.mjs';
import { expandEvents, parseIcs, zonedToUtc, createCalendars } from '../server/home/calendar.mjs';

test('screen timers run, ring, stop by hand or by themselves', () => {
  const db = openDb();
  const t0 = 1_800_000_000_000;
  const t = startTimer(db, { label: ' 감자국 ', seconds: 10 }, t0);
  assert.equal(t.label, '감자국');
  assert.equal(t.status, 'running');
  assert.equal(listTimers(db, t0 + 10_000)[0].status, 'ringing');
  assert.equal(endTimer(db, t.id, t0 + 12_000).status, 'done');
  assert.equal(listTimers(db, t0 + 13_000).length, 0);
  assert.throws(() => endTimer(db, t.id), { status: 409 });
  const c = startTimer(db, { seconds: 60 }, t0);
  assert.equal(endTimer(db, c.id, t0 + 5000).status, 'cancelled');
  startTimer(db, { seconds: 1 }, t0);
  assert.equal(listTimers(db, t0 + 1000 + RING_LIMIT_MS).length, 0, 'ringing too long closes itself');
  assert.throws(() => startTimer(db, { seconds: 0 }), { status: 400 });
});

const sensor = timers => ({ entity_id: 'sensor.jubang_timers', attributes: { friendly_name: '주방 Timers', timers } });

test('Google Home timers sensor is read into timers', () => {
  const list = googleTimersFromState(sensor([
    { timer_id: 'timer/1', fire_time: 1_800_000_010, duration: '0:00:10', status: 'set', label: null },
    { timer_id: 'timer/2', fire_time: null, duration: '0:10:00', remaining: '0:07:45', status: 'paused', label: '파스타' },
    { timer_id: 'timer/3', fire_time: 1_800_000_000, duration: '1 day, 0:00:00', status: 'ringing' },
    { timer_id: 'timer/4', status: 'unknown' },
  ]));
  assert.equal(list.length, 3);
  assert.deepEqual(list[0], { id: 'timer/1', source: 'google', device: '주방', entity_id: 'sensor.jubang_timers', label: null,
    seconds: 10, ends_at: 1_800_000_010_000, remaining_s: null, status: 'running' });
  assert.equal(list[1].remaining_s, 465);
  assert.equal(list[1].label, '파스타');
  assert.equal(list[2].seconds, 86400);
  assert.equal(list[2].status, 'ringing');
  assert.deepEqual(googleTimersFromState({ entity_id: 'x', attributes: {} }), []);
});

test('Google timer poller discovers sensors and reports changes and failures', async () => {
  let timers = [];
  let down = false;
  const ha = {
    states: async () => [{ entity_id: 'sensor.jubang_timers', attributes: { timers: [] } }, { entity_id: 'sensor.other', attributes: {} }],
    state: async () => { if (down) throw new Error('HA 꺼짐'); return sensor(timers); },
  };
  const seen = [];
  const g = createGoogleTimers({ ha, onChange: s => seen.push(s.status + ':' + s.timers.length), log: {} });
  await g.tick();
  assert.deepEqual(g.get().entities, ['sensor.jubang_timers']);
  timers = [{ timer_id: 't', fire_time: 2e9, duration: '0:00:10', status: 'set' }];
  await g.tick();
  await g.tick();
  assert.deepEqual(seen, ['ok:0', 'ok:1'], 'only changes are reported');
  const failing = { ...ha, states: async () => { throw new Error('HA 꺼짐'); } };
  const g2 = createGoogleTimers({ ha: failing, log: {} });
  for (let i = 0; i < 3; i++) await g2.tick();
  assert.equal(g2.get().status, 'error');
  void down;
});

const ICS = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:a
DTSTART;TZID=Asia/Seoul:20261201T093000
DTEND;TZID=Asia/Seoul:20261201T103000
RRULE:FREQ=WEEKLY;BYDAY=MO,TH
EXDATE;TZID=Asia/Seoul:20261228T093000
SUMMARY:엄마 요가\\, 동네
END:VEVENT
BEGIN:VEVENT
UID:a
RECURRENCE-ID;TZID=Asia/Seoul:20261224T093000
DTSTART;TZID=Asia/Seoul:20261224T140000
DTEND;TZID=Asia/Seoul:20261224T150000
SUMMARY:엄마 요가(옮김)
END:VEVENT
BEGIN:VEVENT
UID:b
DTSTART;VALUE=DATE:20261224
DTEND;VALUE=DATE:20261226
SUMMARY:아빠 출장
END:VEVENT
BEGIN:VEVENT
UID:c
DTSTART:20261224T230000Z
DTEND:20261225T000000Z
SUMMARY:회의
END:VEVENT
BEGIN:VEVENT
UID:d
DTSTART;VALUE=DATE:20200105
RRULE:FREQ=YEARLY
SUMMARY:생일
END:VEVENT
BEGIN:VEVENT
UID:e
DTSTART;TZID=Asia/Seoul:20261101T200000
DTEND;TZID=Asia/Seoul:20261101T210000
RRULE:FREQ=MONTHLY;BYDAY=-1TH;UNTIL=20270101T000000Z
SUMMARY:월말 모임
END:VEVENT
BEGIN:VEVENT
UID:f
DTSTART;TZID=Asia/Seoul:20261224T120000
DTEND;TZID=Asia/Seoul:20261224T130000
STATUS:CANCELLED
SUMMARY:취소된 점심
END:VEVENT
END:VCALENDAR`;

test('iCal: recurrence, exceptions, all-day spans, UTC times', () => {
  const ev = parseIcs(ICS.replace(/\n/g, '\r\n'));
  const on = day => expandEvents(ev, day, day).map(e => e.title);
  assert.deepEqual(on('2026-12-24'), ['아빠 출장', '엄마 요가(옮김)'], '24th: moved yoga and trip; cancelled hidden');
  assert.deepEqual(on('2026-12-31'), ['엄마 요가, 동네', '월말 모임'], 'last Thursday of December');
  assert.deepEqual(on('2026-11-26'), ['월말 모임'], 'yoga only starts in December');
  assert.deepEqual(on('2026-12-25'), ['아빠 출장', '회의'], 'UTC 23:00 is 08:00 next day in Seoul');
  assert.deepEqual(on('2026-12-28'), [], 'EXDATE removes Monday 28th');
  assert.deepEqual(on('2026-12-21'), ['엄마 요가, 동네']);
  assert.deepEqual(on('2027-01-05'), ['생일']);
  assert.deepEqual(on('2027-01-28'), ['엄마 요가, 동네'], 'UNTIL stops the monthly rule (yoga goes on)');
  const yoga = expandEvents(ev, '2026-12-21', '2026-12-21')[0];
  assert.equal(yoga.start, zonedToUtc('2026-12-21', '09:30:00', 'Asia/Seoul'));
  assert.equal(yoga.end - yoga.start, 3600_000);
});

test('calendar fetch never exposes the secret URL and keeps the last copy', async () => {
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'cal-'));
  writeFileSync(join(dir, 'mom.url'), 'webcal://calendar.google.com/calendar/ical/secret123/basic.ics\n');
  let ok = true;
  const urls = [];
  const fetchImpl = async url => { urls.push(url); return ok ? new Response(ICS) : new Response('no', { status: 404 }); };
  const warnings = [];
  const cals = createCalendars({ calendars: [{ name: '엄마', color: '#c00', url_file: join(dir, 'mom.url') }, { name: '아빠', url_file: join(dir, 'missing.url') }],
    fetchImpl, refreshMs: 0, log: { warn: m => warnings.push(m) } });
  const first = await cals.agenda('2026-12-21', '2026-12-21');
  assert.equal(urls[0], 'https://calendar.google.com/calendar/ical/secret123/basic.ics');
  assert.equal(first.events[0].who, '엄마');
  assert.equal(first.calendars[1].ok, false);
  assert.equal(first.calendars[1].error, '주소 파일이 없어요.');
  ok = false;
  await cals.agenda('2026-12-21', '2026-12-21');
  await new Promise(r => setTimeout(r, 10));
  const second = await cals.agenda('2026-12-21', '2026-12-21');
  assert.equal(second.events.length, 1, 'last good copy kept');
  assert.match(second.calendars[0].error, /404/);
  assert.ok(!JSON.stringify(second).includes('secret123') && !warnings.join().includes('secret123'));
});
