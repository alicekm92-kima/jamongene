#!/usr/bin/env node
// Refresh the 4.2" labels by hand. The server also refreshes them on its own schedule.
// Usage: node scripts/esl-screens.mjs [fridge_prep|fridge_kids|door|all] [--dry-run] [--force] [--now YYYY-MM-DDTHH:MM]
import { join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { openDb } from '../server/db/index.mjs';
import { loadConfig } from '../server/core/config.mjs';
import { createHa } from '../server/core/ha.mjs';
import { fetchDayWeather } from '../server/core/weather.mjs';
import { runScreen, SCREENS, seoulNow } from '../server/esl/screens_job.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const which = args.find(a => !a.startsWith('--') && a !== opt('--now')) ?? 'all';
const root = resolve(import.meta.dirname, '..');
const dataDir = resolve(process.env.FAMILY_OS_DATA_DIR || join(root, 'data'));
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = openDb(join(dataDir, 'family-os.sqlite'));
const config = loadConfig();
const ha = createHa(config.ha ?? {});
const place = config.weather ?? { latitude: 37.5665, longitude: 126.978 };
const nowSeoul = opt('--now') ?? seoulNow();
const names = which === 'all' ? Object.keys(SCREENS).filter(n => config.esl?.[n]?.entity_id) : [which];

if (!ha) { console.error('HA 설정이 없어요(family.json의 ha.url / ha.tokenFile).'); process.exit(1); }
for (const name of names) {
  try {
    const res = await runScreen(db, name, {
      ha, entityId: config.esl?.[name]?.entity_id, nowSeoul, dryRun: args.includes('--dry-run'), force: args.includes('--force'),
      getWeather: day => fetchDayWeather({ ...place, day }), log: m => console.log(m),
    });
    console.log(new Date().toISOString(), name, JSON.stringify({ status: res.status, day: res.day, menu: res.menu, weather_ok: res.weather_ok }));
  } catch (failure) {
    console.error(new Date().toISOString(), name, failure.message);
    process.exitCode = 1;
  }
}
