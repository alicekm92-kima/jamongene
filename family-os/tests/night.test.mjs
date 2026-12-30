import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNightMode, inWindow, nightState } from '../server/home/night.mjs';

const at = hm => Date.parse(`2026-12-30T${hm}:00+09:00`);

test('night window crosses midnight', () => {
  assert.equal(inWindow('23:10', '22:00', '06:30'), true);
  assert.equal(inWindow('03:00', '22:00', '06:30'), true);
  assert.equal(inWindow('06:30', '22:00', '06:30'), false);
  assert.equal(inWindow('12:00', '22:00', '06:30'), false);
  assert.equal(inWindow('13:00', '12:00', '14:00'), true);
});

test('night mode: time alone without lights; with lights only when all are known off', () => {
  assert.equal(nightState({ now: at('23:00') }).active, true);
  assert.equal(nightState({ now: at('21:59') }).active, false);
  const lights = (a, b) => ({ 'light.a': a, 'light.b': b });
  assert.equal(nightState({ now: at('23:00'), lights: lights('off', 'off') }).active, true);
  assert.equal(nightState({ now: at('23:00'), lights: lights('off', 'on') }).active, false, 'someone is in the kitchen');
  assert.equal(nightState({ now: at('23:00'), lights: lights('off', null) }).active, false, 'unknown light: stay on');
  assert.equal(nightState({ now: at('15:00'), lights: lights('off', 'off') }).active, false, 'lights off in the day: not night');
});

test('night mode job polls HA lights and tells the screen when it changes', async () => {
  let state = 'on', t = at('23:00');
  const changes = [];
  const ha = { state: async id => { if (id === 'light.bad') throw new Error('x'); return { state }; } };
  const n = createNightMode({ ha, config: { from: '22:00', to: '06:30', lights: ['light.jubang', 'not-an-entity'] }, onChange: c => changes.push(c), now: () => t, log: () => {} });
  await n.poll();
  assert.equal(n.get().active, false);
  state = 'off'; await n.poll();
  assert.equal(n.get().active, true);
  assert.deepEqual(changes, ['night']);
  t = at('07:00'); await n.poll();
  assert.equal(n.get().active, false);
  assert.equal(changes.length, 2);
  const broken = createNightMode({ ha, config: { lights: ['light.bad'] }, now: () => at('23:00'), log: () => {} });
  await broken.poll();
  assert.equal(broken.get().active, false, 'HA unreachable: never dark by mistake');
  assert.equal(createNightMode({ ha, config: { from: '25:00' }, now: () => at('22:30') }).get().from, '22:00', 'bad time falls back');
});
