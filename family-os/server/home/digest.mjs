// Daycare notes (알림장) and recent notices, read by Codex into what to bring (준비물), what the
// teachers asked, and a one-line summary per child. Nothing is invented when the notes say nothing:
// an empty list means "none found", and the screen says it was read automatically.
import { addDays, seoulDay } from '../core/time.mjs';

export const DIGEST_VERSION = 'digest-v1';
const KEY = 'home.digest';
const REPORT_DAYS = 4, NOTICE_DAYS = 7, KEEP_DAYS = 30;

const str = { type: 'string' };
const day = { type: ['string', 'null'] };
const obj = props => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props });
export const DIGEST_SCHEMA = obj({
  supplies: { type: 'array', items: obj({ child: str, item: str, date: day, source_date: str }) },
  requests: { type: 'array', items: obj({ child: str, text: str, date: day, source_date: str }) },
  summary: { type: 'array', items: obj({ child: str, date: str, text: str }) },
});

const given = name => (/^[가-힣]{3}$/.test(name) ? name.slice(1) : name);
const clean = text => String(text ?? '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();

export function digestPrompt(names) {
  return [
    '어린이집 알림장과 공지를 읽고 집에서 챙길 것을 JSON으로 정리해 주세요. 문서마다 [날짜 · 아이 · 종류]가 앞에 있어요.',
    `아이 이름: ${names.join(', ')}. child에는 이 이름 중 하나를 쓰고, 반 전체·원 전체 공지면 "공통"이라고 쓰세요.`,
    'supplies: 선생님이 보내 달라고 한 준비물만 (예: 여벌옷, 내복, 개인 컵, 행사 준비물). item은 짧게(예: "여벌 내복 1벌").',
    '  date는 가져갈 날(YYYY-MM-DD). "내일", "다음 주 월요일" 같은 말은 그 문서 날짜 기준으로 계산하세요. 날짜가 없으면 null.',
    'requests: 준비물이 아닌 부탁·확인 요청 (예: 답장, 동의서, 하원 시간 알려 주기, 투약의뢰서). text는 한 줄로.',
    'summary: 아이마다 가장 최근 알림장 하루를 40자 안쪽 한 문장으로 (무엇을 하고 어땠는지). 알림장이 없는 아이는 넣지 마세요.',
    '부모가 보낸 글은 참고만 하고 준비물·요청으로 만들지 마세요. 문서에 없는 준비물은 절대 지어내지 말고, 없으면 빈 배열로 두세요.',
  ].join('\n');
}

/** Store the last few weeks of daycare notes. Returns how many notes changed. */
export async function syncReports(db, kidsnote, today, now = Date.now()) {
  const kids = db.prepare('SELECT id FROM kids').all();
  const upsert = db.prepare(`INSERT INTO daycare_reports (id, child_id, date, from_center, content, fetched_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET content = excluded.content, date = excluded.date, fetched_at = excluded.fetched_at
    WHERE daycare_reports.content <> excluded.content OR daycare_reports.date <> excluded.date`);
  let changed = 0;
  for (const k of kids) {
    for (const r of await kidsnote.reports(k.id, 10)) {
      const date = String(r.date_written ?? r.created ?? '').slice(0, 10);
      if (!date || date < addDays(today, -KEEP_DAYS)) continue;
      changed += upsert.run(r.id, k.id, date, r.is_sent_from_center === false ? 0 : 1, clean(r.content), now).changes;
    }
  }
  db.prepare('DELETE FROM daycare_reports WHERE date < ?').run(addDays(today, -KEEP_DAYS));
  return changed;
}

/** The documents the digest reads: recent notes (newest first) and recent center notices. */
export function digestDocs(db, today, notices = []) {
  const names = new Map(db.prepare('SELECT id, name FROM kids').all().map(k => [k.id, given(k.name)]));
  const reports = db.prepare('SELECT * FROM daycare_reports WHERE date >= ? ORDER BY date DESC, id DESC').all(addDays(today, -REPORT_DAYS));
  const docs = reports.map(r => ({ date: r.date, child: names.get(r.child_id) ?? '아이', kind: r.from_center ? '알림장' : '부모가 보낸 글', text: r.content.slice(0, 2500) }));
  for (const n of notices) {
    const date = String(n.created ?? '').slice(0, 10);
    if (!date || date < addDays(today, -NOTICE_DAYS)) continue;
    docs.push({ date, child: '공통', kind: '공지', text: `${clean(n.title)}\n${clean(n.content)}`.slice(0, 1500) });
  }
  return { names: [...names.values()], docs };
}

/** The stored digest, or null when there is none or it cannot be read (never throws). */
export const loadDigest = db => {
  try {
    const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(KEY);
    const v = row && JSON.parse(String(row.value));
    return v && typeof v === 'object' ? v : null;
  } catch { return null; }
};
const saveDigest = (db, value) => db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(KEY, JSON.stringify(value));

/** Read Kidsnote, ask Codex when the documents changed, store the result. A failure keeps the last result. */
export async function runDigest(db, { llm, kidsnote, now = Date.now() }) {
  const today = seoulDay(new Date(now));
  const prev = loadDigest(db);
  try {
    await syncReports(db, kidsnote, today, now);
    const centers = db.prepare('SELECT DISTINCT center_id FROM kids').all().map(r => r.center_id);
    const notices = (await Promise.all(centers.map(c => kidsnote.notices(c, 15)))).flat();
    const { names, docs } = digestDocs(db, today, notices);
    let out = { supplies: [], requests: [], summary: [] };
    if (docs.length) {
      const prompt = `${digestPrompt(names)}\n\n${docs.map(d => `[${d.date} · ${d.child} · ${d.kind}]\n${d.text}`).join('\n\n---\n\n')}`;
      out = (await llm.ask({ task: 'home_digest', version: DIGEST_VERSION, input: { names, docs }, prompt, schema: DIGEST_SCHEMA })).output;
    }
    const value = { at: now, ok: true, error: null, docs: docs.length, ...out };
    saveDigest(db, value);
    return value;
  } catch (failure) {
    const value = { ...(prev ?? { supplies: [], requests: [], summary: [] }), ok: false, error: failure.message, failed_at: now };
    saveDigest(db, value);
    return value;
  }
}

const seoulHM = now => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(now));

/** Every 30 minutes from 07:00 to 21:30 (notes come in the afternoon), plus on demand. */
export function createDigestJob({ db, llm, kidsnote, onChange = () => {}, log = console.log, everyMs = 30 * 60_000, now = () => Date.now() }) {
  let chain = Promise.resolve(), timer = null, first = null;
  const run = () => (chain = chain.then(async () => {
    const before = JSON.stringify(loadDigest(db) ?? {});
    const v = await runDigest(db, { llm, kidsnote, now: now() });
    if (!v.ok) log(`알림장 요약 실패: ${v.error}`);
    const after = JSON.stringify(v);
    if (before.replace(/"(at|failed_at)":\d+/g, '') !== after.replace(/"(at|failed_at)":\d+/g, '')) onChange('digest');
    return v;
  }).catch(e => { try { log(`알림장 요약 오류: ${e.message}`); } catch {} return loadDigest(db); }));
  return {
    run,
    start() {
      first = setTimeout(run, 60_000);
      timer = setInterval(() => { const hm = seoulHM(now()); if (hm >= '07:00' && hm <= '21:30') run(); }, everyMs);
    },
    stop() { clearTimeout(first); clearInterval(timer); },
    idle: () => chain,
  };
}
