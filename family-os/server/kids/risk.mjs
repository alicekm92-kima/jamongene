// Allergy rules for the daycare menu. Output is only "contains" / "possible" or nothing.
// Nothing here ever says a dish is safe: no flag means "the rules found nothing".

export const ALLERGIES = {
  fish: {
    label: '생선',
    numbers: [7], // 고등어 on the national 19-item list; other fish have no number
    contains: ['생선', '고등어', '삼치', '갈치', '꽁치', '임연수', '가자미', '동태', '명태', '북어', '북엇', '황태',
      '코다리', '대구', '연어', '참치', '다랑어', '멸치', '어묵', '맛살', '피쉬', '피시', '조기', '굴비', '장어',
      '뱅어', '쥐포', '빙어', '도미', '광어', '아귀', '아구', '민어', '병어', '방어', '청어', '정어리', '메로',
      '가쓰오', '가다랑어', '어간장', '까나리', '꼬치어묵'],
    possible: ['액젓', '젓갈', '우동', '어육'],
  },
  crustacean: {
    label: '갑각류',
    numbers: [8, 9],
    contains: ['새우', '게살', '꽃게', '대게', '킹크랩', '크랩', '랍스터', '가재', '새우젓'],
    possible: ['해물', '해산물', '씨푸드'],
  },
};

/** Judge one menu item for one allergy key. Returns null or { verdict, reasons }. */
export function judgeItem(item, allergyKey) {
  const rule = ALLERGIES[allergyKey];
  if (!rule) return null;
  const reasons = [];
  for (const n of item.allergens ?? []) if (rule.numbers.includes(n)) reasons.push(`알레르기 번호 ${n}`);
  for (const word of rule.contains) if (item.name.includes(word)) reasons.push(`'${word}'`);
  if (reasons.length) return { verdict: 'contains', reasons: unique(reasons) };
  for (const word of rule.possible) if (item.name.includes(word)) reasons.push(`'${word}'(재료 확인 필요)`);
  return reasons.length ? { verdict: 'possible', reasons: unique(reasons) } : null;
}

/** Words of the allergy that appear in a day's 원산지 row (it names fish species). */
export function originHits(origin, allergyKey) {
  const rule = ALLERGIES[allergyKey];
  return rule ? unique(rule.contains.filter(w => origin.includes(w))) : [];
}

const unique = list => [...new Set(list)];
