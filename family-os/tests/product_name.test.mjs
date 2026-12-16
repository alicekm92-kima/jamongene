import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packAmount, parseProductTitle } from '../server/pantry/product_name.mjs';

test('coupang item titles', () => {
  const p = parseProductTitle('서울우유 목장의 신선함이 살아있는 우유, 1L, 3개');
  assert.deepEqual([p.title, p.pack_size, p.pack_unit, p.count], ['서울우유 목장의 신선함이 살아있는 우유', 1, 'L', 3]);
  assert.equal(packAmount(p), 1000);
  const pork = parseProductTitle('선진포크 한돈 오겹살 수육용 (냉장), 1kg, 1개');
  assert.equal(pork.storage_hint, '냉장');
  assert.equal(packAmount(pork), 1000);
});

test('titles without commas', () => {
  const p = parseProductTitle('서울우유 A2플러스 멸균 우유 170ml 18개');
  assert.deepEqual([p.title, p.pack_size, p.pack_unit, p.count], ['서울우유 A2플러스 멸균 우유', 170, 'ml', 18]);
});

test('unknown shape leaves fields null', () => {
  const p = parseProductTitle('선진포크 한돈 오겹살 수육용 외');
  assert.equal(p.count, null);
  assert.equal(p.pack_size, null);
});
