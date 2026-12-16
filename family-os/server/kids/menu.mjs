// Monthly daycare menu: find the 식단 notice, read its image with Codex, store the days,
// flag items per child, and let the parent confirm each flag.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { transaction } from '../db/index.mjs';
import { UserError, need } from '../core/errors.mjs';
import { isDay } from '../core/time.mjs';
import { MENU_PROMPT_VERSION, MENU_SCHEMA, SLOTS, menuPrompt } from './menu_extract.mjs';
import { ALLERGIES, judgeItem, originHits } from './risk.mjs';

export const isMonth = v => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** The newest notice whose title announces the menu for `month` (YYYY-MM). */
export function findMenuNotice(notices, month) {
  const [year, mon] = month.split('-').map(Number);
  const hits = notices.filter(n => {
    const t = (n.title ?? '').replace(/\s+/g, '');
    const m = t.match(/(?:(\d{2}|\d{4})년)?(\d{1,2})월(?:영양)?식단/);
    if (!m || Number(m[2]) !== mon || !n.attached_images?.length) return false;
    if (m[1]) return (m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1])) === year;
    // No year in the title: the notice is posted in the month before or the month itself.
    const posted = new Date(n.created);
    const postedIndex = posted.getUTCFullYear() * 12 + posted.getUTCMonth();
    const target = year * 12 + (mon - 1);
    return target - postedIndex >= 0 && target - postedIndex <= 1;
  });
  return hits.sort((a, b) => String(b.created).localeCompare(String(a.created)))[0] ?? null;
}

export function listKids(db) {
  return db.prepare('SELECT * FROM kids ORDER BY id').all().map(k => ({ ...k, allergies: JSON.parse(k.allergies) }));
}

export function upsertKid(db, { id, name, center_id, allergies, menu_alert }) {
  need(Number.isInteger(id), '아이 id가 필요해요.');
  if (allergies !== undefined) {
    need(Array.isArray(allergies) && allergies.every(a => ALLERGIES[a]), `알레르기는 ${Object.keys(ALLERGIES).join(', ')} 중에서 골라 주세요.`);
  }
  db.prepare(`INSERT INTO kids (id, name, center_id, allergies, menu_alert) VALUES (?, ?, ?, COALESCE(?, '[]'), COALESCE(?, 0))
              ON CONFLICT(id) DO UPDATE SET name = COALESCE(excluded.name, name), center_id = COALESCE(excluded.center_id, center_id),
                allergies = COALESCE(?, allergies), menu_alert = COALESCE(?, menu_alert)`)
    .run(id, name ?? null, center_id ?? null, allergies ? JSON.stringify(allergies) : null, menu_alert == null ? null : Number(!!menu_alert),
      allergies ? JSON.stringify(allergies) : null, menu_alert == null ? null : Number(!!menu_alert));
  return listKids(db).find(k => k.id === id);
}

/**
 * Fetch and store the menu for one month. Returns { status: 'not_posted' | 'unchanged' | 'imported', month_id }.
 * Re-importing a changed image keeps the parent's marks for items with the same date, slot and name.
 */
export async function importMonth(db, { llm, kidsnote, dataDir, centerId, month }) {
  need(isMonth(month), '월은 YYYY-MM 형식이어야 해요.');
  const notice = findMenuNotice(await kidsnote.notices(centerId), month);
  if (!notice) return { status: 'not_posted', month };
  const imageMeta = notice.attached_images[0];
  const image = await kidsnote.image(imageMeta.original || imageMeta.large);
  const sha = createHash('sha256').update(image).digest('hex');
  const existing = db.prepare('SELECT * FROM menu_months WHERE center_id = ? AND month = ?').get(centerId, month);
  if (existing?.image_sha256 === sha) return { status: 'unchanged', month_id: existing.id };

  const rel = join('menu', `${centerId}-${month}-${sha.slice(0, 10)}.jpg`);
  mkdirSync(join(dataDir, 'menu'), { recursive: true });
  writeFileSync(join(dataDir, rel), image);

  const answer = await llm.ask({
    task: 'kids_menu', version: MENU_PROMPT_VERSION, input: { month, sha }, imageHashes: [sha],
    images: [join(dataDir, rel)], prompt: menuPrompt(`${month.replace('-', '년 ')}월 식단표`), schema: MENU_SCHEMA,
  });
  const out = answer.output;
  if (`${out.year}-${String(out.month).padStart(2, '0')}` !== month) {
    throw new UserError(422, `식단표가 ${month}가 아니라 ${out.year}-${out.month}로 읽혔어요. 공지를 확인해 주세요.`);
  }
  const days = out.days.filter(d => isDay(d.date) && d.date.startsWith(month));
  need(days.length >= 10, '식단표에서 날짜를 충분히 읽지 못했어요.', 422);

  const id = transaction(db, () => {
    const kept = existing ? keptMarks(db, existing.id) : new Map();
    db.prepare(`INSERT INTO menu_months (center_id, month, notice_id, notice_title, image_sha256, image_file, llm_key, legend)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(center_id, month) DO UPDATE SET notice_id = excluded.notice_id, notice_title = excluded.notice_title,
                  image_sha256 = excluded.image_sha256, image_file = excluded.image_file, llm_key = excluded.llm_key,
                  legend = excluded.legend, extracted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), notified_at = NULL`)
      .run(centerId, month, notice.id, notice.title, sha, rel, answer.key, JSON.stringify(out.legend));
    const monthId = db.prepare('SELECT id FROM menu_months WHERE center_id = ? AND month = ?').get(centerId, month).id;
    db.prepare('DELETE FROM menu_days WHERE month_id = ?').run(monthId);
    db.prepare('DELETE FROM menu_items WHERE month_id = ?').run(monthId);
    const addDay = db.prepare('INSERT INTO menu_days (month_id, date, closed, origin, unreadable) VALUES (?, ?, ?, ?, ?)');
    const addItem = db.prepare('INSERT INTO menu_items (month_id, date, slot, position, name, allergens) VALUES (?, ?, ?, ?, ?, ?)');
    for (const d of days) {
      addDay.run(monthId, d.date, d.closed ? 1 : 0, d.origin ?? '', d.unreadable ?? '');
      for (const slot of SLOTS) {
        (d[slot] ?? []).forEach((it, i) => {
          const name = String(it.name).trim();
          if (name) addItem.run(monthId, d.date, slot, i, name, JSON.stringify(it.allergens ?? []));
        });
      }
    }
    flagMonth(db, monthId, kept);
    return monthId;
  });
  return { status: 'imported', month_id: id, replaced: !!existing };
}

function keptMarks(db, monthId) {
  const rows = db.prepare(`SELECT i.date, i.slot, i.name, m.child_id, m.user_verdict, m.note, m.reviewed_by, m.reviewed_at
                           FROM menu_marks m JOIN menu_items i ON i.id = m.item_id
                           WHERE i.month_id = ? AND m.user_verdict IS NOT NULL`).all(monthId);
  return new Map(rows.map(r => [`${r.date}|${r.slot}|${r.name}|${r.child_id}`, r]));
}

/** Run the allergy rules over a month and (re)create the automatic marks. */
export function flagMonth(db, monthId, kept = new Map()) {
  const kids = listKids(db).filter(k => k.allergies.length);
  const items = db.prepare('SELECT * FROM menu_items WHERE month_id = ?').all(monthId);
  const put = db.prepare(`INSERT INTO menu_marks (item_id, child_id, auto_verdict, reasons, user_verdict, note, reviewed_by, reviewed_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                          ON CONFLICT(item_id, child_id) DO UPDATE SET auto_verdict = excluded.auto_verdict, reasons = excluded.reasons`);
  for (const item of items) {
    const parsed = { name: item.name, allergens: JSON.parse(item.allergens) };
    for (const kid of kids) {
      const found = kid.allergies.map(a => judgeItem(parsed, a)).filter(Boolean);
      const verdict = found.some(f => f.verdict === 'contains') ? 'contains' : found.length ? 'possible' : null;
      const user = kept.get(`${item.date}|${item.slot}|${item.name}|${kid.id}`);
      if (!verdict && !user) continue;
      put.run(item.id, kid.id, verdict, JSON.stringify(found.flatMap(f => f.reasons)),
        user?.user_verdict ?? null, user?.note ?? null, user?.reviewed_by ?? null, user?.reviewed_at ?? null);
    }
  }
}

/** Re-run the rules (e.g. after allergy settings change); parent marks are kept. */
export function refreshFlags(db, monthId) {
  transaction(db, () => {
    db.prepare(`UPDATE menu_marks SET auto_verdict = NULL, reasons = '[]'
                WHERE item_id IN (SELECT id FROM menu_items WHERE month_id = ?)`).run(monthId);
    flagMonth(db, monthId);
    db.prepare(`DELETE FROM menu_marks WHERE auto_verdict IS NULL AND user_verdict IS NULL
                AND item_id IN (SELECT id FROM menu_items WHERE month_id = ?)`).run(monthId);
  });
}

/** Parent's own call on one item for one child: 'risk', 'ok', or null to clear. */
export function markItem(db, itemId, { child_id, verdict, note, actor = 'local' }) {
  need(db.prepare('SELECT 1 FROM menu_items WHERE id = ?').get(itemId), '메뉴를 찾을 수 없어요.', 404);
  need(db.prepare('SELECT 1 FROM kids WHERE id = ?').get(child_id), '아이를 찾을 수 없어요.', 404);
  need(verdict === null || verdict === 'risk' || verdict === 'ok', "표시는 'risk', 'ok', null 중 하나예요.");
  db.prepare(`INSERT INTO menu_marks (item_id, child_id, user_verdict, note, reviewed_by, reviewed_at)
              VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
              ON CONFLICT(item_id, child_id) DO UPDATE SET user_verdict = excluded.user_verdict,
                note = COALESCE(excluded.note, note), reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at`)
    .run(itemId, child_id, verdict, note ?? null, actor);
  return db.prepare('SELECT * FROM menu_marks WHERE item_id = ? AND child_id = ?').get(itemId, child_id);
}

/** Everything the review page needs for one month. */
export function getMonth(db, centerId, month) {
  const m = db.prepare('SELECT * FROM menu_months WHERE center_id = ? AND month = ?').get(centerId, month);
  if (!m) return null;
  const kids = listKids(db).filter(k => k.center_id === centerId);
  const marks = db.prepare(`SELECT m.* FROM menu_marks m JOIN menu_items i ON i.id = m.item_id WHERE i.month_id = ?`).all(m.id);
  const byItem = Map.groupBy(marks, r => r.item_id);
  const items = Map.groupBy(db.prepare('SELECT * FROM menu_items WHERE month_id = ? ORDER BY date, slot, position').all(m.id), r => r.date);
  const days = db.prepare('SELECT * FROM menu_days WHERE month_id = ? ORDER BY date').all(m.id).map(d => {
    const list = (items.get(d.date) ?? []).map(i => ({
      ...i, allergens: JSON.parse(i.allergens),
      marks: Object.fromEntries((byItem.get(i.id) ?? []).map(r => [r.child_id, { ...r, reasons: JSON.parse(r.reasons) }])),
    }));
    const warnings = {};
    for (const kid of kids) {
      const hits = kid.allergies.flatMap(a => originHits(d.origin, a));
      const covered = list.some(i => i.marks[kid.id]?.auto_verdict === 'contains' || i.marks[kid.id]?.user_verdict === 'risk');
      if (hits.length && !covered) warnings[kid.id] = `원산지 칸에 ${hits.join(', ')}이(가) 있는데 해당 메뉴를 찾지 못했어요.`;
    }
    return { ...d, closed: !!d.closed, slots: Object.fromEntries(SLOTS.map(s => [s, list.filter(i => i.slot === s)])), warnings };
  });
  return { ...m, legend: JSON.parse(m.legend), kids, days };
}

/** Flagged items for one child, for the alert and the summary on the page. */
export function riskSummary(month, childId) {
  const risky = [];
  let pending = 0;
  for (const d of month.days) {
    for (const slot of SLOTS) {
      for (const item of d.slots[slot]) {
        const mark = item.marks[childId];
        if (!mark) continue;
        const flagged = mark.user_verdict === 'risk' || (mark.user_verdict !== 'ok' && mark.auto_verdict);
        if (!flagged) continue;
        if (!mark.user_verdict) pending++;
        risky.push({ date: d.date, slot, name: item.name, verdict: mark.user_verdict ?? mark.auto_verdict, reasons: mark.reasons });
      }
    }
  }
  const warnings = month.days.filter(d => d.warnings[childId]).map(d => ({ date: d.date, text: d.warnings[childId] }));
  const unreadable = month.days.filter(d => d.unreadable).map(d => d.date);
  return { risky, pending, warnings, unreadable };
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const SLOT_LABEL = { morning_snack: '오전간식', lunch: '점심', afternoon_snack: '오후간식' };
const md = date => { const d = new Date(`${date}T00:00:00Z`); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEK[d.getUTCDay()]})`; };

export function alertMessage(month, kid, summary, link) {
  const allergy = kid.allergies.map(a => ALLERGIES[a].label).join('·');
  const [, mon] = month.month.split('-').map(Number);
  const lines = [`${kid.name} ${mon}월 식단 ${allergy} 확인`];
  if (!summary.risky.length && !summary.warnings.length) {
    lines.push('자동 확인에서 걸린 메뉴가 없어요. 안전하다는 뜻은 아니니 식단표를 한 번 봐 주세요.');
  } else {
    const days = Map.groupBy(summary.risky, r => r.date);
    lines.push(`걸린 메뉴 ${summary.risky.length}개 · ${days.size}일`);
    for (const [date, list] of days) {
      lines.push(`${md(date)} ${list.map(r => `${r.name}${r.verdict === 'possible' ? '(확인 필요)' : ''}`).join(', ')}`);
    }
    for (const w of summary.warnings) lines.push(`${md(w.date)} ${w.text}`);
  }
  if (summary.unreadable.length) lines.push(`글자가 흐린 날 ${summary.unreadable.length}일: ${summary.unreadable.map(md).join(' ')}`);
  lines.push('AI가 이미지를 읽은 결과라 틀릴 수 있어요. 식단표와 대조해 표시해 주세요.');
  if (link) lines.push(link);
  return { title: `${mon}월 식단 알레르기 확인`, message: lines.join('\n') };
}

export { SLOT_LABEL };
