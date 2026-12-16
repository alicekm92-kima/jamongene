import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/index.mjs';
import { createLlm } from '../server/core/llm.mjs';
import { createIngredient } from '../server/pantry/ingredients.mjs';
import { mapTitles, saveUserMapping } from '../server/pantry/mapping.mjs';

function fakeRunner(calls) {
  return async ({ prompt }) => {
    calls.push(prompt);
    const titles = [...prompt.matchAll(/^\d+\) (.+)$/gm)].map(m => m[1]);
    return { model: 'fake', output: { items: titles.map(raw => ({
      raw, is_food: !raw.includes('물티슈'), ingredient: raw.includes('우유') ? '우유' : raw.includes('물티슈') ? null : '오겹살',
      storage: raw.includes('물티슈') ? null : '냉장', confidence: 0.9,
    })) } };
  };
}

test('LLM is asked once per new title, then the saved mapping is reused', async () => {
  const db = openDb();
  const milk = createIngredient(db, { name: '우유', measure: 'count', storage: '냉장' });
  const calls = [];
  const llm = createLlm(db, { runner: fakeRunner(calls), enabled: true });
  const titles = ['서울우유 목장의 신선함이 살아있는 우유, 1L, 3개', '깨끗한나라 물티슈 캡형 70매, 10개'];
  const first = await mapTitles(db, llm, 'coupang', titles);
  assert.equal(calls.length, 1, 'one batched call');
  assert.equal(first[0].ingredient_id, milk.id);
  assert.equal(first[0].count, 3, 'quantity from rules, not the LLM');
  assert.equal(first[1].is_food, 0);
  await mapTitles(db, llm, 'coupang', titles);
  assert.equal(calls.length, 1, 'no second call');
});

test('suggested ingredient kept when not in the master yet', async () => {
  const db = openDb();
  const llm = createLlm(db, { runner: fakeRunner([]), enabled: true });
  const [row] = await mapTitles(db, llm, 'coupang', ['선진포크 한돈 오겹살 수육용 (냉장), 1kg, 1개']);
  assert.equal(row.ingredient_id, null);
  assert.equal(row.suggested_ingredient, '오겹살');
});

test('a user decision wins over the LLM', async () => {
  const db = openDb();
  const calls = [];
  const llm = createLlm(db, { runner: fakeRunner(calls), enabled: true });
  saveUserMapping(db, 'coupang', '깨끗한나라 물티슈 캡형 70매, 10개', { is_food: false });
  const [row] = await mapTitles(db, llm, 'coupang', ['깨끗한나라 물티슈 캡형 70매, 10개']);
  assert.equal(row.decided_by, 'user');
  assert.equal(calls.length, 0);
});

test('LLM switched off gives a clear error; failures are logged and not cached as answers', async () => {
  const db = openDb();
  await assert.rejects(createLlm(db, { enabled: false }).ask({ task: 't', version: '1', input: 'x', prompt: 'p', schema: {} }), { status: 503 });
  const broken = createLlm(db, { runner: async () => { throw new Error('boom'); }, enabled: true });
  await assert.rejects(broken.ask({ task: 't', version: '1', input: 'x', prompt: 'p', schema: {} }), { status: 502 });
  assert.equal(db.prepare('SELECT error FROM llm_cache').get().error, 'boom');
  const ok = createLlm(db, { runner: async () => ({ output: { a: 1 }, model: 'm' }), enabled: true });
  assert.deepEqual((await ok.ask({ task: 't', version: '1', input: 'x', prompt: 'p', schema: {} })).output, { a: 1 });
});
