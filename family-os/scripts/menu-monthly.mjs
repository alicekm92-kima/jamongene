#!/usr/bin/env node
// Monthly daycare menu job. Run daily (e.g. 09:10) by launchd:
//   - from the 20th it looks for next month's 식단 notice, otherwise this month's;
//   - imports it when new or changed, then pushes the risky-menu alert once per month and child.
// Usage: node scripts/menu-monthly.mjs [--month YYYY-MM] [--dry-run]
import { join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { openDb } from '../server/db/index.mjs';
import { createLlm } from '../server/core/llm.mjs';
import { loadConfig } from '../server/core/config.mjs';
import { createHaNotifier } from '../server/core/notify.mjs';
import { seoulDay } from '../server/core/time.mjs';
import { createKidsnote } from '../server/kids/kidsnote.mjs';
import { runMonthly } from '../server/kids/monthly.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const dryRun = args.includes('--dry-run');

const root = resolve(import.meta.dirname, '..');
const dataDir = resolve(process.env.FAMILY_OS_DATA_DIR || join(root, 'data'));
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = openDb(join(dataDir, 'family-os.sqlite'));
const config = loadConfig();
const notifier = createHaNotifier(config.notify ?? {});

try {
  const result = await runMonthly(db, {
    llm: createLlm(db), kidsnote: createKidsnote(), dataDir, config, notifier, dryRun,
    today: seoulDay(), month: opt('--month'), log: console.log,
  });
  console.log(JSON.stringify(result));
} catch (failure) {
  console.error(failure.message);
  // A dead login must not look like "no menu": tell the parent once.
  if (failure.status === 401 && notifier && !dryRun) {
    await notifier.send({ title: '키즈노트 재로그인 필요', message: '키즈노트 로그인이 만료돼 식단표를 가져오지 못했어요. 쿠키를 다시 넣어 주세요.' }).catch(() => {});
  }
  process.exitCode = 1;
}
