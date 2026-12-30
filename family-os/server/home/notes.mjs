// 전달사항: what the family should not forget for the next daycare day, from rules over the app's own
// data (medicine, supplies, the menu, weather, the event sheet). Rules, not AI: each line says why.
import { addDays } from '../core/time.mjs';
import { upcomingDaycareDays } from '../esl/screens_job.mjs';
import { eventsBetween } from '../kids/events.mjs';
import { checked, SLOT_KO } from './household.mjs';

const given = name => (/^[가-힣]{3}$/.test(name) ? name.slice(1) : name);
export const supplyKey = s => `supply:${s.child}:${s.item}:${s.date ?? s.source_date}`;

/** Supplies to show: for today up to the prep day, or undated ones from the last two days. */
export function suppliesFor(db, digest, { today, prepDay }) {
  return (digest?.supplies ?? [])
    .filter(s => (s.date ? s.date >= today && s.date <= prepDay : s.source_date >= addDays(today, -2)))
    .map(s => ({ ...s, key: supplyKey(s), done: checked(db, supplyKey(s)) }))
    .sort((a, b) => (a.date ?? '9').localeCompare(b.date ?? '9'));
}

/**
 * notes: [{ level: 'alert' | 'info', text, key? }] — key makes a line tickable (packed, done).
 * prepDay: the day being prepared for (today until 15:00, then tomorrow).
 */
export function buildNotes(db, { today, hour, prepDay, weather, meds, digest, menuKids, chores = null }) {
  const notes = [];
  const isOpen = day => upcomingDaycareDays(db, day, 1, 1).length > 0;
  const open = isOpen(prepDay), openToday = prepDay === today ? open : isOpen(today);
  const when = prepDay === today ? '오늘' : '내일';

  for (const { child, med } of meds) {
    if (!med) continue;
    if (med.daycare && med.slots.includes('lunch') && open) {
      const key = `med-pack:${med.id}:${prepDay}`;
      notes.push({ level: 'alert', text: `${child} 어린이집 약 챙기기 (${med.name} · 점심) · 투약의뢰서`, key, done: checked(db, key) });
    }
    // Doses past their time and not ticked today (the daycare lunch dose is the teachers').
    const late = [['morning', 10], ['lunch', 14], ['evening', 21]]
      .filter(([slot, h]) => med.slots.includes(slot) && hour >= h && !med.done[slot] && !(slot === 'lunch' && med.daycare && openToday));
    if (late.length) notes.push({ level: 'alert', text: `${child} ${late.map(([s]) => SLOT_KO[s]).join('·')} 약 체크 안 됨` });
  }

  const supplies = suppliesFor(db, digest, { today, prepDay }).filter(s => !s.done);
  if (supplies.length) notes.push({ level: 'alert', text: `준비물: ${supplies.map(s => `${s.child === '공통' ? '' : `${s.child} `}${s.item}`).join(', ')}` });

  for (const kid of menuKids.filter(k => k.menu_alert && !k.closed)) {
    const hits = kid.items.filter(i => i.slot === 'lunch' && i.verdict);
    if (hits.length) notes.push({ level: 'alert', text: `${when} ${given(kid.child)} 점심 확인: ${hits.map(i => i.name).join(' · ')}` });
  }

  const centers = [...new Set(menuKids.map(k => k.center_id))];
  const events = centers.flatMap(c => eventsBetween(db, c, prepDay, prepDay));
  if (events.some(e => e.kind === 'birthday')) notes.push({ level: 'info', text: `${when} 어린이집 생일파티` });
  for (const e of events.filter(e => e.kind === 'event')) notes.push({ level: 'info', text: `${when} 행사: ${e.title}` });

  if (weather) {
    if (weather.pop >= 60) notes.push({ level: 'info', text: `${when} 비 ${weather.pop}% · 우산 챙기기` });
    if ((weather.pm10 ?? 0) > 80 || (weather.pm25 ?? 0) > 35) notes.push({ level: 'info', text: `${when} 미세먼지 나쁨 · 마스크` });
  }

  const due = (chores?.repeat ?? []).filter(c => c.left != null && c.left <= 0);
  if (due.length) notes.push({ level: 'info', text: `집안일: ${due.map(c => `${c.title} ${c.left === 0 ? '오늘' : `${-c.left}일 지남`}`).join(', ')}` });

  const requests = (digest?.requests ?? []).filter(r => (r.date ? r.date >= today : r.source_date >= addDays(today, -2)));
  for (const r of requests) {
    const key = `request:${r.child}:${r.text}:${r.date ?? r.source_date}`;
    notes.push({ level: 'info', text: `선생님: ${r.child === '공통' ? '' : `${r.child} `}${r.text}`, key, done: checked(db, key) });
  }
  return notes;
}
