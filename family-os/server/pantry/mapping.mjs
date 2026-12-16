// Map raw purchase/receipt titles to ingredients. Order: saved mapping → rules → LLM (batched).
import { parseProductTitle } from './product_name.mjs';

export const MAPPING_PROMPT_VERSION = 'map-v1';

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['raw', 'is_food', 'ingredient', 'storage', 'confidence'],
        properties: {
          raw: { type: 'string' },
          is_food: { type: 'boolean' },
          ingredient: { type: ['string', 'null'] },
          storage: { type: ['string', 'null'], enum: ['냉장', '냉동', '실온', null] },
          confidence: { type: 'number' },
        },
      },
    },
  },
};

function prompt(titles, known) {
  return [
    '너는 가정용 식재료 재고 시스템의 분류기다. 쇼핑몰/영수증 상품명을 표준 식재료로 분류해.',
    '- 먹거나 요리에 쓰는 것만 is_food=true. 생활용품·기저귀·물티슈·세제·장난감 등은 false.',
    '- ingredient는 가능하면 아래 "기존 식재료" 중 하나를 그대로 쓰고, 없으면 짧은 일반명(브랜드·용량 제외)으로.',
    '- storage는 집에서 보관할 위치. 확실하지 않으면 null.',
    '- confidence는 0~1. 상품명만으로 판단이 어렵다면 0.6 미만으로.',
    '- raw는 입력 문자열을 그대로 돌려줘.',
    `기존 식재료: ${known.length ? known.join(', ') : '(없음)'}`,
    '상품명:',
    ...titles.map((t, i) => `${i + 1}) ${t}`),
  ].join('\n');
}

/**
 * Returns one mapping per title: { raw, is_food, ingredient_id, suggested_ingredient,
 * pack_size, pack_unit, count, storage_hint, decided_by, confidence }.
 * New LLM answers are saved to product_mappings; user decisions are never overwritten.
 */
export async function mapTitles(db, llm, source, titles) {
  const unique = [...new Set(titles.map(t => String(t).trim()).filter(Boolean))];
  const saved = db.prepare('SELECT * FROM product_mappings WHERE source = ? AND raw_name = ?');
  const result = new Map();
  const unknown = [];
  for (const raw of unique) {
    const row = saved.get(source, raw);
    if (row) result.set(raw, row);
    else unknown.push(raw);
  }
  if (unknown.length && llm) {
    const ingredients = db.prepare('SELECT id, name FROM ingredients WHERE archived_at IS NULL').all();
    const byName = new Map(ingredients.map(i => [i.name, i.id]));
    for (let i = 0; i < unknown.length; i += 25) {
      const chunk = unknown.slice(i, i + 25);
      const { key, output } = await llm.ask({
        task: 'map_titles', version: MAPPING_PROMPT_VERSION, input: chunk,
        prompt: prompt(chunk, ingredients.map(x => x.name)), schema: SCHEMA,
      });
      const answers = new Map(output.items.map(a => [a.raw, a]));
      for (const raw of chunk) {
        const a = answers.get(raw);
        const parsed = parseProductTitle(raw);
        const row = {
          source, raw_name: raw, is_food: a ? (a.is_food ? 1 : 0) : null,
          ingredient_id: a?.ingredient ? byName.get(a.ingredient) ?? null : null,
          suggested_ingredient: a?.ingredient ?? null,
          storage_hint: parsed.storage_hint ?? a?.storage ?? null,
          pack_size: parsed.pack_size, pack_unit: parsed.pack_unit, count: parsed.count,
          decided_by: 'llm', confidence: a?.confidence ?? 0, llm_cache_key: key,
        };
        if (a) {
          db.prepare(`INSERT OR IGNORE INTO product_mappings (source, raw_name, is_food, ingredient_id, suggested_ingredient,
                      storage_hint, pack_size, pack_unit, count, decided_by, confidence, llm_cache_key)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
            row.source, row.raw_name, row.is_food, row.ingredient_id, row.suggested_ingredient, row.storage_hint,
            row.pack_size, row.pack_unit, row.count, row.decided_by, row.confidence, row.llm_cache_key);
        }
        result.set(raw, row);
      }
    }
  }
  return titles.map(t => {
    const raw = String(t).trim();
    return result.get(raw) ?? { source, raw_name: raw, is_food: null, decided_by: null, ...parseProductTitle(raw) };
  });
}

/** A person fixed a mapping: it wins over every later automatic answer. */
export function saveUserMapping(db, source, raw, { is_food, ingredient_id, pack_size, pack_unit, count }) {
  db.prepare(`INSERT INTO product_mappings (source, raw_name, is_food, ingredient_id, pack_size, pack_unit, count, decided_by, confidence)
              VALUES (?, ?, ?, ?, ?, ?, ?, 'user', 1)
              ON CONFLICT(source, raw_name) DO UPDATE SET is_food = excluded.is_food, ingredient_id = excluded.ingredient_id,
                pack_size = excluded.pack_size, pack_unit = excluded.pack_unit, count = excluded.count,
                decided_by = 'user', confidence = 1`).run(source, raw, is_food ? 1 : 0, ingredient_id ?? null,
    pack_size ?? null, pack_unit ?? null, count ?? null);
}
