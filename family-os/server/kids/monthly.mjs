// The monthly menu job, separate from the CLI so tests can drive it with fakes.
import { addDays } from '../core/time.mjs';
import { importEvents } from './events.mjs';
import { alertMessage, getMonth, importMonth, listKids, refreshFlags, riskSummary, upsertKid } from './menu.mjs';

/** Which month to look at: from the 20th, next month's sheet (notices come out 23rd–1st). */
export function targetMonth(today) {
  const day = Number(today.slice(8, 10));
  return day >= 20 ? addDays(`${today.slice(0, 7)}-01`, 32).slice(0, 7) : today.slice(0, 7);
}

/** Copy children from Kidsnote, with allergies and alert flags from the local config. */
export async function syncKids(db, kidsnote, config) {
  const settings = config.kids ?? {};
  for (const c of await kidsnote.children()) {
    const s = settings[String(c.id)] ?? {};
    upsertKid(db, { id: c.id, name: c.name, center_id: c.center_id, allergies: s.allergies, menu_alert: s.menu_alert });
  }
  return listKids(db);
}

export async function runMonthly(db, { llm, kidsnote, dataDir, config, notifier, dryRun = false, today, month, log = () => {} }) {
  const kids = await syncKids(db, kidsnote, config);
  if (!kids.some(k => k.menu_alert && k.allergies.length)) log('경고: 알림을 받을 아이가 없어요(설정 파일의 kids.<id>.menu_alert / allergies 확인).');
  month ??= targetMonth(today);
  const results = [];
  for (const centerId of [...new Set(kids.map(k => k.center_id).filter(Boolean))]) {
    // Event sheets (birthday parties etc.): this month (revisions) and the target month. Never blocks the menu.
    for (const m of new Set([today?.slice(0, 7), month].filter(Boolean))) {
      try { log(`center ${centerId} ${m} 행사표: ${(await importEvents(db, { llm, kidsnote, dataDir, centerId, month: m })).status}`); }
      catch (failure) { log(`center ${centerId} ${m} 행사표 실패: ${failure.message}`); }
    }
    const imported = await importMonth(db, { llm, kidsnote, dataDir, centerId, month });
    log(`center ${centerId} ${month}: ${imported.status}`);
    if (imported.status === 'not_posted') { results.push({ centerId, month, ...imported }); continue; }
    if (imported.status === 'unchanged') refreshFlags(db, imported.month_id);
    const view = getMonth(db, centerId, month);
    const alerts = [];
    if (!view.notified_at || dryRun) {
      for (const kid of view.kids.filter(k => k.menu_alert)) {
        const link = config.public_url ? `${config.public_url.replace(/\/$/, '')}/menu.html?month=${month}&child=${kid.id}` : null;
        const msg = alertMessage(view, kid, riskSummary(view, kid.id), link);
        if (dryRun || !notifier) log(`[${dryRun ? 'dry-run' : 'no notifier'}] ${msg.title}\n${msg.message}`);
        else await notifier.send({ ...msg, link });
        alerts.push({ child_id: kid.id, sent: !dryRun && !!notifier });
      }
      if (!dryRun && notifier) db.prepare(`UPDATE menu_months SET notified_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(view.id);
    }
    results.push({ centerId, month, ...imported, alerts });
  }
  return results;
}
