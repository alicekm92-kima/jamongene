#!/usr/bin/env node
// Refresh the 옷방 ESL. launchd runs it at 21:00 (tomorrow), 03:00 and 08:00 (today).
// Usage: node scripts/esl-closet.mjs [--dry-run] [--force] [--now YYYY-MM-DDTHH:MM]
import { join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { openDb } from '../server/db/index.mjs';
import { loadConfig } from '../server/core/config.mjs';
import { createHa } from '../server/core/ha.mjs';
import { fetchDayWeather } from '../server/core/weather.mjs';
import { runCloset } from '../server/esl/closet_job.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const root = resolve(import.meta.dirname, '..');
const dataDir = resolve(process.env.FAMILY_OS_DATA_DIR || join(root, 'data'));
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = openDb(join(dataDir, 'family-os.sqlite'));
const config = loadConfig();
const ha = createHa(config.ha ?? config.notify ?? {});
const place = config.weather ?? { latitude: 37.5665, longitude: 126.978 };
const nowSeoul = opt('--now') ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' })
  .format(new Date()).replace(' ', 'T');

try {
  if (!ha) throw new Error('HA 설정이 없어요(family.json의 ha.url / ha.tokenFile).');
  const result = await runCloset(db, {
    ha, entityId: config.esl?.closet?.entity_id, nowSeoul, dryRun: args.includes('--dry-run'), force: args.includes('--force'),
    getWeather: day => fetchDayWeather({ ...place, day }), log: m => console.log(m),
  });
  console.log(new Date().toISOString(), JSON.stringify({ status: result.status, day: result.day, model: result.model }));
} catch (failure) {
  console.error(new Date().toISOString(), failure.message);
  process.exitCode = 1;
}
