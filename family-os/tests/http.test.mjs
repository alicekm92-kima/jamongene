import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { openDb } from '../server/db/index.mjs';
import { createApp } from '../server/server.mjs';
import { seed } from '../fixtures/seed.mjs';

test('HTTP API: list, act, undo, errors', async t => {
  const db = openDb();
  seed(db, '2026-12-16');
  const server = createServer(createApp({ db, llm: null })).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };

  assert.equal((await call('GET', '/api/health')).body.ok, true);
  const kids = (await call('GET', '/api/kids-food')).body;
  const soup = kids.ready.find(i => i.name === '소고기뭇국');
  const used = await call('POST', `/api/inventory/lots/${soup.lot_id}/actions`, { kind: 'use_one' });
  assert.equal(used.body.lot.qty, 2);
  assert.equal(used.body.lot.closed_at, null);
  const undone = await call('POST', `/api/transactions/${used.body.transaction_id}/undo`);
  assert.equal(undone.body.lots[0].qty, 3);
  const bad = await call('POST', `/api/inventory/lots/${soup.lot_id}/actions`, { kind: 'use', qty: 10 });
  assert.equal(bad.status, 409);
  assert.match(bad.body.error, /남은 양/);
  assert.equal((await call('GET', '/api/nope')).status, 404);
  // iPad inventory page and the routes it reads.
  const page = await fetch(base + '/inventory.html');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>재고<\/title>/);
  // Kitchen home: works with no HA, no calendars and no weather configured.
  const home = (await call('GET', '/api/home')).body;
  assert.equal(home.timers.google_status, 'off');
  assert.equal(home.agenda, null);
  assert.ok(home.kids.ready.length);
  const timer = (await call('POST', '/api/timers', { label: '라면', seconds: 180 })).body;
  assert.equal((await call('GET', '/api/home')).body.timers.screen[0].label, '라면');
  assert.equal((await call('POST', `/api/timers/${timer.id}/end`)).body.status, 'cancelled');
  const overview = (await call('GET', '/api/inventory/overview')).body;
  assert.equal(overview.find(o => o.name === '계란').low, true);
  assert.ok(Array.isArray((await call('GET', '/api/inventory/due')).body));
  const recent = (await call('GET', '/api/transactions/recent?limit=5')).body;
  assert.equal(recent.length, 5);
  assert.equal(recent[0].kind, 'undo');
  const foreign = await fetch(base + '/api/ingredients', { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' });
  assert.equal(foreign.status, 403);
  // Through the tunnel without Cloudflare Access: refused, pages included.
  assert.equal((await fetch(base + '/api/health', { headers: { 'cf-connecting-ip': '1.2.3.4' } })).status, 403);
  assert.equal((await fetch(base + '/menu.html', { headers: { 'cf-connecting-ip': '1.2.3.4' } })).status, 403);
  const viaAccess = await fetch(base + '/api/health', { headers: { 'cf-connecting-ip': '1.2.3.4', 'cf-access-authenticated-user-email': 'a@example.com' } });
  assert.equal(viaAccess.status, 200);
});
