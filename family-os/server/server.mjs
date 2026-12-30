import { createServer } from 'node:http';
import { mkdirSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db/index.mjs';
import { UserError, need } from './core/errors.mjs';
import { createLlm } from './core/llm.mjs';
import { createIngredient, listIngredients, updateIngredient } from './pantry/ingredients.mjs';
import { applyAction, createLot, dueSoon, getLot, history, listLots, recentTransactions, stockOverview, undo } from './pantry/inventory.mjs';
import { cookBatch, kidsFood, upsertPreparedFood } from './pantry/prepared.mjs';
import { addFresh, pantryBoard } from './pantry/board.mjs';
import { mapTitles, saveUserMapping } from './pantry/mapping.mjs';
import { getMonth, importMonth, isMonth, listKids, markItem } from './kids/menu.mjs';
import { createKidsnote } from './kids/kidsnote.mjs';
import { loadConfig } from './core/config.mjs';
import { createHa } from './core/ha.mjs';
import { endTimer, startTimer, createGoogleTimers } from './home/timers.mjs';
import { createCalendars } from './home/calendar.mjs';
import { createWeatherCache, homeSnapshot } from './home/home.mjs';
import { createEslScreens } from './esl/screens_job.mjs';
import { addChore, addFamilyNote, doneChore, endMed, removeChore, setCheck, setDose, setFamilyNote, startMed, updateChore, updateMed } from './home/household.mjs';
import { createDigestJob } from './home/digest.mjs';
import { createNightMode } from './home/night.mjs';
import { seoulDay } from './core/time.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function createApp({ db, llm, kidsnote = null, dataDir = null, googleTimers = null, calendars = null, weather = null, onChange = null, digestJob = null, noteKeywords = undefined, nightMode = null }) {
  const clients = new Set();
  const changed = topic => {
    for (const res of clients) res.write(`event: changed\ndata: ${JSON.stringify({ topic, at: Date.now() })}\n\n`);
    try { onChange?.(topic); } catch (failure) { console.error(failure); }
  };

  const routes = [
    ['GET', '/api/health', () => ({ ok: true, schema: db.prepare('PRAGMA user_version').get().user_version })],

    ['GET', '/api/home', () => homeSnapshot({ db, googleTimers, calendars, weather, noteKeywords, nightMode })],
    ['POST', '/api/timers', ({ body, actor }) => write('timers', () => startTimer(db, { ...body, actor }))],
    ['POST', '/api/timers/:id/end', ({ params }) => write('timers', () => endTimer(db, params.id))],
    ['POST', '/api/meds', ({ body, actor }) => write('home', () => startMed(db, { ...body, actor }, seoulDay()))],
    ['PATCH', '/api/meds/:id', ({ params, body }) => write('home', () => updateMed(db, params.id, body, seoulDay()))],
    ['POST', '/api/meds/:id/end', ({ params }) => write('home', () => endMed(db, params.id, seoulDay()))],
    ['PUT', '/api/meds/:id/dose', ({ params, body, actor }) => write('home', () => setDose(db, params.id, { ...body, actor }))],
    ['POST', '/api/chores', ({ body }) => write('home', () => addChore(db, body))],
    ['POST', '/api/chores/:id/remove', ({ params }) => write('home', () => removeChore(db, params.id))],
    ['PATCH', '/api/chores/:id', ({ params, body }) => write('home', () => updateChore(db, params.id, body))],
    ['POST', '/api/chores/:id/done', ({ params, body, actor }) => write('home', () => doneChore(db, params.id, { day: seoulDay(), undo: !!body.undo, actor }))],
    ['POST', '/api/home/notes', ({ body, actor }) => write('home', () => addFamilyNote(db, { ...body, actor }))],
    ['PATCH', '/api/home/notes/:id', ({ params, body }) => write('home', () => setFamilyNote(db, params.id, body))],
    ['PUT', '/api/home/checks', ({ body, actor }) => write('home', () => setCheck(db, body.key, !!body.done, actor))],
    ['POST', '/api/home/digest/refresh', async () => {
      need(digestJob, '키즈노트 연결이 설정되지 않았어요.', 503);
      const v = await digestJob.run();
      changed('digest');
      return { ok: v?.ok ?? false, error: v?.error ?? null };
    }],
    ['GET', '/api/ingredients', ({ query }) => listIngredients(db, { q: query.get('q') || undefined })],
    ['POST', '/api/ingredients', ({ body }) => write('ingredients', () => createIngredient(db, body))],
    ['PATCH', '/api/ingredients/:id', ({ params, body }) => write('ingredients', () => updateIngredient(db, params.id, body))],

    ['GET', '/api/inventory', ({ query }) => listLots(db, {
      location: query.get('location') || undefined, kind: query.get('kind') || undefined,
      audience: query.get('audience') || undefined, includeClosed: query.get('closed') === '1',
    })],
    ['GET', '/api/inventory/overview', () => stockOverview(db)],
    ['GET', '/api/inventory/due', () => dueSoon(db)],
    ['GET', '/api/transactions/recent', ({ query }) => recentTransactions(db, { limit: query.get('limit') })],
    ['POST', '/api/inventory/lots', ({ body, actor }) => write('inventory', () => createLot(db, { ...body, actor }))],
    ['GET', '/api/inventory/lots/:id', ({ params }) => getLot(db, params.id) ?? notFound()],
    ['GET', '/api/inventory/lots/:id/history', ({ params }) => history(db, params.id)],
    ['POST', '/api/inventory/lots/:id/actions', ({ params, body, actor }) =>
      write('inventory', () => applyAction(db, params.id, { ...body, actor }))],
    ['POST', '/api/transactions/:id/undo', ({ params, actor }) => write('inventory', () => undo(db, params.id, actor))],

    ['GET', '/api/prepared-foods', () => db.prepare('SELECT * FROM prepared_foods ORDER BY name').all()],
    ['POST', '/api/prepared-foods', ({ body }) => write('prepared', () => upsertPreparedFood(db, body))],
    ['POST', '/api/cook', ({ body, actor }) => write('inventory', () => cookBatch(db, { ...body, actor }))],
    ['GET', '/api/kids-food', () => kidsFood(db)],
    ['GET', '/api/pantry/board', () => pantryBoard(db)],
    ['POST', '/api/pantry/fresh', ({ body, actor }) => write('inventory', () => addFresh(db, { ...body, actor }))],

    ['POST', '/api/mappings/preview', async ({ body }) => {
      need(Array.isArray(body.titles) && body.titles.length <= 200, 'titles(최대 200개)가 필요해요.');
      return mapTitles(db, llm, body.source ?? 'manual', body.titles);
    }],
    ['PUT', '/api/mappings', ({ body }) => write('mappings', () => {
      need(body.source && body.raw_name, 'source와 raw_name이 필요해요.');
      saveUserMapping(db, body.source, body.raw_name, body);
      return { ok: true };
    })],

    ['GET', '/api/kids', () => listKids(db)],
    ['GET', '/api/kids/menu', ({ query }) => {
      const month = query.get('month');
      need(isMonth(month), 'month=YYYY-MM이 필요해요.');
      const centerId = Number(query.get('center')) || listKids(db)[0]?.center_id;
      return getMonth(db, centerId, month) ?? notFound();
    }],
    ['POST', '/api/kids/menu/import', async ({ body }) => {
      need(kidsnote && dataDir, '키즈노트 연결이 설정되지 않았어요.', 503);
      need(isMonth(body.month), 'month=YYYY-MM이 필요해요.');
      const centerId = Number(body.center) || listKids(db)[0]?.center_id;
      need(centerId, '아이 정보가 아직 없어요. 월간 작업을 먼저 한 번 돌려 주세요.', 409);
      const result = await importMonth(db, { llm, kidsnote, dataDir, centerId, month: body.month });
      changed('menu');
      return result;
    }],
    ['PUT', '/api/kids/menu/items/:id/mark', ({ params, body, actor }) => write('menu', () => markItem(db, params.id, { ...body, actor }))],
    ['GET', '/api/kids/menu/image', ({ query }) => {
      need(isMonth(query.get('month')), 'month=YYYY-MM이 필요해요.');
      const row = db.prepare('SELECT image_file FROM menu_months WHERE month = ? ORDER BY id LIMIT 1').get(query.get('month'));
      need(row && dataDir, '식단표 이미지가 없어요.', 404);
      return { file: join(dataDir, row.image_file), type: 'image/jpeg' };
    }],
  ].map(([method, path, handler]) => ({
    method, handler,
    keys: [...path.matchAll(/:(\w+)/g)].map(m => m[1]),
    pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(\\d+)')}$`),
  }));

  function write(topic, fn) {
    const result = fn();
    changed(topic);
    return result;
  }
  const notFound = () => { throw new UserError(404, '찾을 수 없어요.'); };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://family-os.local');
    try {
      // Requests through the Cloudflare tunnel must have passed Cloudflare Access.
      // Safety net in case the Access application is ever missing or misconfigured.
      if (req.headers['cf-connecting-ip'] && !req.headers['cf-access-authenticated-user-email']) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('가족 로그인(Cloudflare Access)이 필요해요.');
      }
      if (req.method === 'GET' && url.pathname === '/api/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write('retry: 5000\n\n');
        clients.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
        req.on('close', () => { clearInterval(ping); clients.delete(res); });
        return;
      }
      if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res);

      // State-changing requests must come from this site (same rule as the family dashboard).
      const { origin, host } = req.headers;
      if (req.method !== 'GET' && origin && origin !== `http://${host}` && origin !== `https://${host}`) {
        throw new UserError(403, '같은 주소에서 다시 시도해 주세요.');
      }
      const route = routes.find(r => r.method === req.method && r.pattern.test(url.pathname));
      if (!route) throw new UserError(404, '없는 주소예요.');
      const match = url.pathname.match(route.pattern);
      const params = Object.fromEntries(route.keys.map((k, i) => [k, Number(match[i + 1])]));
      const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJson(req) : {};
      // Behind Cloudflare Access the verified email identifies who changed what.
      const actor = req.headers['cf-access-authenticated-user-email'] || 'local';
      const result = await route.handler({ params, query: url.searchParams, body, actor });
      if (result?.file && result.type) {
        res.writeHead(200, { 'Content-Type': result.type, 'Cache-Control': 'private, max-age=86400' });
        return res.end(readFileSync(result.file));
      }
      send(res, 200, result);
    } catch (failure) {
      if (failure instanceof UserError) return send(res, failure.status, { error: failure.message });
      console.error(failure);
      send(res, 500, { error: '서버에서 문제가 생겼어요.' });
    }
  }
  handle.changed = changed;
  return handle;
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new UserError(413, '요청이 너무 커요.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new UserError(400, 'JSON 형식이 아니에요.'); }
}

function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
function serveStatic(pathname, res) {
  const file = resolve(root, 'public', '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(join(root, 'public')) || !existsSync(file)) {
    res.writeHead(404); return res.end();
  }
  res.writeHead(200, { 'Content-Type': TYPES[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(readFileSync(file));
}

// Compare real paths: launchd starts us through the `current` release symlink.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataDir = resolve(process.env.FAMILY_OS_DATA_DIR || join(root, 'data'));
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = openDb(join(dataDir, 'family-os.sqlite'));
  const config = loadConfig();
  const ha = createHa(config.ha ?? {});
  let app;
  const googleTimers = createGoogleTimers({ ha, entities: config.home?.google_timer_entities ?? null,
    intervalMs: config.home?.google_timer_poll_ms ?? 2000, onChange: () => app?.changed('timers') });
  const calendars = createCalendars({ calendars: config.calendars ?? [] });
  const weather = createWeatherCache(config.weather ?? {});
  const eslScreens = createEslScreens({ db, ha, config: config.esl ?? {}, getWeather: weather });
  const llm = createLlm(db), kidsnote = createKidsnote();
  const digestJob = createDigestJob({ db, llm, kidsnote, onChange: topic => app?.changed(topic) });
  const nightMode = createNightMode({ ha, config: config.home?.night ?? {}, onChange: topic => app?.changed(topic) });
  app = createApp({ db, llm, kidsnote, dataDir, googleTimers, calendars, weather, digestJob, noteKeywords: config.home?.note_keywords, nightMode,
    onChange: topic => eslScreens.notify(topic) });
  digestJob.start();
  nightMode.start();
  googleTimers.start();
  eslScreens.start();
  // Not HOST: zsh sets HOST to the machine name, which would expose the server on the LAN.
  const host = process.env.FAMILY_OS_HOST || '127.0.0.1';
  const port = Number(process.env.FAMILY_OS_PORT || process.env.PORT || 39200);
  createServer(app).listen(port, host, () => console.log(`Family OS on http://${host}:${port}`));
}
