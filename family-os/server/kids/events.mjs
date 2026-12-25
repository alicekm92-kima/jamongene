// Monthly daycare event sheet (Kidsnote "N월 행사표" notice): find it, read its image(s) with Codex,
// store the dated events. Birthday parties are their own kind so screens can always show them.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { transaction } from '../db/index.mjs';
import { UserError, need } from '../core/errors.mjs';
import { isDay } from '../core/time.mjs';
import { isMonth } from './menu.mjs';

export const EVENTS_PROMPT_VERSION = 'events-v2';
const MAX_IMAGES = 4;

export const EVENTS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['found', 'year', 'month', 'events', 'unreadable'],
  properties: {
    found: { type: 'boolean', description: '첨부 이미지 중에 월간 행사표(달력)가 있으면 true' },
    year: { type: 'integer' },
    month: { type: 'integer' },
    events: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['date', 'kind', 'title', 'detail'],
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          kind: { type: 'string', enum: ['birthday', 'event', 'closed'], description: 'birthday=생일파티/HAPPY BIRTHDAY, closed=휴원·공휴일·명절, event=그 밖의 행사' },
          title: { type: 'string', description: '짧은 행사 이름(예: "생일파티", "산타행사", "성탄절")' },
          detail: { type: 'string', description: '반·이름·준비물 등 칸에 적힌 나머지 글자. 없으면 ""' },
        },
      },
    },
    unreadable: { type: 'string', description: '확실히 읽지 못한 칸. 없으면 ""' },
  },
};

export function eventsPrompt(month) {
  const [y, m] = month.split('-').map(Number);
  return [
    `첨부한 이미지에서 어린이집 ${y}년 ${m}월 행사표(월간 달력)를 찾아 날짜별 행사를 옮겨 적어라. 식단표 이미지는 무시한다.`,
    '- 날짜는 칸 위치(요일 열과 주)로 정한다. 칸 안에 인쇄된 숫자가 달력과 맞지 않으면 실제 달력의 요일을 따른다.',
    '- 여러 날에 걸친 띠(예: 15~16일)는 날마다 하나씩 적는다.',
    '- "HAPPY BIRTHDAY", "생일파티", "생일잔치"는 kind=birthday, title "생일파티", detail에 반·이름을 적는다.',
    '- 일요일마다 있는 "휴식" 표시는 적지 않는다. 공휴일·휴원(어린이집이 문을 닫는 날)만 kind=closed.',
    '- 교사 휴가 집중기간, 가정보육 권장 기간처럼 어린이집이 문은 여는 기간은 kind=event로 적는다.',
    '- 추측하지 마라. 확실히 읽지 못한 칸은 unreadable에 적는다.',
    '- 행사표가 없으면 found=false, events=[].',
  ].join('\n');
}

/** The newest notice that announces the event sheet for `month`: "12월 행사표", "1월 행사일정표", "식단표 및 행사표". */
export function findEventNotice(notices, month) {
  const [year, mon] = month.split('-').map(Number);
  const hits = notices.filter(n => {
    const t = (n.title ?? '').replace(/\s+/g, '');
    if (!n.attached_images?.length || !/행사|일정표/.test(t)) return false;
    const months = [...t.matchAll(/(\d{1,2})월/g)].map(m => Number(m[1]));
    if (!months.includes(mon)) return false;
    const posted = new Date(n.created);
    const diff = year * 12 + (mon - 1) - (posted.getUTCFullYear() * 12 + posted.getUTCMonth());
    return diff >= 0 && diff <= 1;
  });
  return hits.sort((a, b) => String(b.created).localeCompare(String(a.created)))[0] ?? null;
}

/** Returns { status: 'not_posted' | 'unchanged' | 'imported' | 'no_sheet', month_id? }. */
export async function importEvents(db, { llm, kidsnote, dataDir, centerId, month }) {
  need(isMonth(month), '월은 YYYY-MM 형식이어야 해요.');
  const notice = findEventNotice(await kidsnote.notices(centerId), month);
  if (!notice) return { status: 'not_posted', month };
  const metas = notice.attached_images.slice(0, MAX_IMAGES);
  const images = [];
  for (const meta of metas) images.push(await kidsnote.image(meta.original || meta.large));
  const hash = createHash('sha256');
  for (const img of images) hash.update(createHash('sha256').update(img).digest());
  const sha = hash.digest('hex');
  const existing = db.prepare('SELECT * FROM daycare_event_months WHERE center_id = ? AND month = ?').get(centerId, month);
  if (existing?.image_sha256 === sha) return { status: 'unchanged', month_id: existing.id };

  mkdirSync(join(dataDir, 'events'), { recursive: true });
  const files = images.map((img, i) => {
    const rel = join('events', `${centerId}-${month}-${sha.slice(0, 10)}-${i}.jpg`);
    writeFileSync(join(dataDir, rel), img);
    return rel;
  });
  const imageHashes = images.map(img => createHash('sha256').update(img).digest('hex'));
  const answer = await llm.ask({
    task: 'daycare_events', version: EVENTS_PROMPT_VERSION, input: { month, sha }, imageHashes,
    images: files.map(f => join(dataDir, f)), prompt: eventsPrompt(month), schema: EVENTS_SCHEMA,
  });
  const out = answer.output;
  if (!out.found) return { status: 'no_sheet', month };
  if (`${out.year}-${String(out.month).padStart(2, '0')}` !== month) {
    throw new UserError(422, `행사표가 ${month}가 아니라 ${out.year}-${out.month}로 읽혔어요.`);
  }
  const events = out.events.filter(e => isDay(e.date) && e.date.startsWith(month) && String(e.title).trim());
  const id = transaction(db, () => {
    db.prepare(`INSERT INTO daycare_event_months (center_id, month, notice_id, notice_title, image_sha256, image_files, llm_key)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(center_id, month) DO UPDATE SET notice_id = excluded.notice_id, notice_title = excluded.notice_title,
                  image_sha256 = excluded.image_sha256, image_files = excluded.image_files, llm_key = excluded.llm_key,
                  extracted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
      .run(centerId, month, notice.id, notice.title, sha, JSON.stringify(files), answer.key);
    const monthId = db.prepare('SELECT id FROM daycare_event_months WHERE center_id = ? AND month = ?').get(centerId, month).id;
    db.prepare('DELETE FROM daycare_events WHERE month_id = ?').run(monthId);
    const add = db.prepare('INSERT INTO daycare_events (month_id, date, kind, title, detail) VALUES (?, ?, ?, ?, ?)');
    for (const e of events) add.run(monthId, e.date, e.kind, String(e.title).trim(), String(e.detail ?? '').trim());
    return monthId;
  });
  return { status: 'imported', month_id: id, events: events.length, replaced: !!existing };
}

/** Events for a center between two days (inclusive), and whether each month in range has a sheet. */
export function eventsBetween(db, centerId, from, to) {
  return db.prepare(`SELECT e.date, e.kind, e.title, e.detail FROM daycare_events e JOIN daycare_event_months m ON m.id = e.month_id
                     WHERE m.center_id = ? AND e.date BETWEEN ? AND ? ORDER BY e.date, e.id`).all(centerId, from, to);
}
export const hasEventSheet = (db, centerId, month) =>
  !!db.prepare('SELECT 1 FROM daycare_event_months WHERE center_id = ? AND month = ?').get(centerId, month);

/** The next birthday party on or after `from`, within ~2 months of sheets. */
export function nextBirthday(db, centerId, from) {
  return db.prepare(`SELECT e.date, e.title, e.detail FROM daycare_events e JOIN daycare_event_months m ON m.id = e.month_id
                     WHERE m.center_id = ? AND e.kind = 'birthday' AND e.date >= ? ORDER BY e.date LIMIT 1`).get(centerId, from) ?? null;
}
