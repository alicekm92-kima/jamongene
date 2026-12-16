// Rule-based parsing of shop product titles. Runs before any LLM call.
// Coupang item titles look like: "서울우유 목장의 신선함이 살아있는 우유, 1L, 3개"
//                                "선진포크 한돈 오겹살 수육용 (냉장), 1kg, 1개"
const SIZE = /^(\d+(?:\.\d+)?)\s*(kg|g|mg|ml|mL|L|l|개입|매|구|입|팩|봉|개|장|정|포)$/;
const COUNT = /^(\d+)\s*(개|팩|봉|세트|박스|묶음)$/;
const STORAGE = [[/냉동/, '냉동'], [/냉장/, '냉장'], [/상온|실온/, '실온']];

/** Returns { title, pack_size, pack_unit, count, storage_hint, parts } — null fields when unknown. */
export function parseProductTitle(raw) {
  const parts = String(raw).split(',').map(s => s.trim()).filter(Boolean);
  let title = parts[0] ?? '';
  let pack_size = null, pack_unit = null, count = null;
  for (const part of parts.slice(1)) {
    const c = part.match(COUNT);
    if (c && count == null && parts.indexOf(part) === parts.length - 1) { count = Number(c[1]); continue; }
    const m = part.replace(/\s+/g, '').match(SIZE);
    if (m && pack_size == null) {
      pack_size = Number(m[1]);
      pack_unit = { l: 'L', mL: 'ml', 개입: '개', 입: '개' }[m[2]] ?? m[2];
      continue;
    }
    // "2개입 x 3" style or "4개" in the middle position.
    const x = part.replace(/\s+/g, '').match(/^(\d+)(?:개입)?x(\d+)$/i);
    if (x) { pack_size = Number(x[1]); pack_unit = '개'; count = Number(x[2]); }
  }
  // Titles without commas: "… 멸균 우유 170ml 18개"
  const tail = parts.length === 1 && title.match(/^(.*?)\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|mL|L)\s*[x×]?\s*(\d+)\s*(개|팩|입)$/);
  if (tail) {
    title = tail[1].trim();
    pack_size = Number(tail[2]);
    pack_unit = { mL: 'ml' }[tail[3]] ?? tail[3];
    count = Number(tail[4]);
  }
  const storage_hint =STORAGE.find(([re]) => re.test(raw))?.[1] ?? null;
  return { title, pack_size, pack_unit, count, storage_hint, parts };
}

/** Grams or millilitres for one pack when the unit allows it. */
export function packAmount({ pack_size, pack_unit }) {
  if (pack_size == null) return null;
  const factor = { g: 1, kg: 1000, mg: 0.001, ml: 1, L: 1000 }[pack_unit];
  return factor ? pack_size * factor : null;
}
