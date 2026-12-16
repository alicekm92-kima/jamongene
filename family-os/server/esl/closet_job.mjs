// Refresh the 옷방 ESL: fetch the forecast, build the screen, and send it through HA's
// ble_esl.write_guarded — only when the content changed, to save the label's battery.
import { createHash } from 'node:crypto';
import { closetDay, closetFailurePayload, closetModel, closetPayload } from './closet.mjs';

const KEY = 'esl.closet';
// The kitchen dishwasher label is a separate, live HA automation. Never write to it from here.
const PROTECTED = [/jubang/i, /373918104e61/i, /dishwasher/i];

export function assertClosetTarget(entityId) {
  if (!/^[a-z_]+\.[a-z0-9_]+$/.test(entityId ?? '')) throw new Error('옷방 ESL entity_id 설정이 없어요(esl.closet.entity_id).');
  if (PROTECTED.some(p => p.test(entityId))) throw new Error(`${entityId}는 주방 식기세척기 라벨이라 쓸 수 없어요.`);
}

const loadState = db => JSON.parse(db.prepare('SELECT value FROM system_settings WHERE key = ?').get(KEY)?.value ?? '{}');
const saveState = (db, v) => db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  .run(KEY, JSON.stringify(v));

/**
 * nowSeoul: 'YYYY-MM-DDTHH:MM' local time. dryRun renders HA's preview image without sending.
 * Returns { status: 'written' | 'unchanged' | 'preview' | 'failed_kept' | 'failed_written', ... }.
 */
export async function runCloset(db, { ha, entityId, getWeather, nowSeoul, dryRun = false, force = false, log = () => {} }) {
  assertClosetTarget(entityId);
  const day = closetDay(nowSeoul);
  const updated = nowSeoul.slice(11, 16);
  const state = loadState(db);

  let payload, model = null, failure = null;
  try {
    model = closetModel(await getWeather(day));
    payload = closetPayload(model, updated);
  } catch (err) {
    failure = err.message;
    log(`날씨 실패: ${failure}`);
    // Keep the last good screen if it is for the same day; otherwise say it failed rather than show an old day.
    if (state.day === day && state.ok && !dryRun) return { status: 'failed_kept', day, error: failure };
    payload = closetFailurePayload(day, updated);
  }

  // The update time changes every run; compare the content without it.
  const hash = createHash('sha256').update(JSON.stringify(payload.slice(0, -1))).digest('hex');
  if (!force && !dryRun && state.hash === hash) return { status: 'unchanged', day };

  const result = await ha.callService('ble_esl', 'write_guarded', {
    entity_id: entityId, payload, background: 'white', dry_run: dryRun, debounce_override_ms: 0,
  }, { response: true });
  const outcome = Object.values(result?.service_response ?? result ?? {})[0];
  log(`HA 응답: ${JSON.stringify(outcome)}`);
  if (dryRun) return { status: 'preview', day, model, outcome };
  const sent = outcome && !['failed', 'error'].includes(outcome.outcome ?? outcome.status);
  if (!sent) throw new Error(`옷방 ESL 전송 실패: ${JSON.stringify(outcome)}`);
  saveState(db, { day, hash, ok: !failure, written_at: nowSeoul });
  return { status: failure ? 'failed_written' : 'written', day, model, outcome };
}
