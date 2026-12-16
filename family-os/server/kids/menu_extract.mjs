// Monthly daycare menu (식단표 image from the Kidsnote notice) → structured days.
// The image is read by Codex; nothing here decides safety — see risk.mjs.
export const MENU_PROMPT_VERSION = 'menu-v1';
export const SLOTS = ['morning_snack', 'lunch', 'afternoon_snack'];

const item = {
  type: 'object', additionalProperties: false, required: ['name', 'allergens'],
  properties: {
    name: { type: 'string', description: '메뉴 이름. 뒤에 붙은 알레르기 번호는 빼고 적는다.' },
    allergens: { type: 'array', items: { type: 'integer' }, description: '이름 뒤 숫자(예: "고등어구이5,6,7" → [5,6,7]). 없으면 []' },
  },
};

export const MENU_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['year', 'month', 'legend', 'days'],
  properties: {
    year: { type: 'integer' },
    month: { type: 'integer' },
    legend: {
      type: 'array', description: '하단 알레르기 유발식품 번호표',
      items: { type: 'object', additionalProperties: false, required: ['number', 'name'],
        properties: { number: { type: 'integer' }, name: { type: 'string' } } },
    },
    days: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['date', 'closed', 'morning_snack', 'lunch', 'afternoon_snack', 'origin', 'unreadable'],
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          closed: { type: 'boolean', description: '공휴일·행사 등으로 식단이 없는 날' },
          morning_snack: { type: 'array', items: item },
          lunch: { type: 'array', items: item },
          afternoon_snack: { type: 'array', items: item },
          origin: { type: 'string', description: '그 날의 원산지 표기 칸 글자 그대로. 없으면 ""' },
          unreadable: { type: 'string', description: '흐리거나 잘려서 확실히 못 읽은 부분. 없으면 ""' },
        },
      },
    },
  },
};

export function menuPrompt(hint) {
  return [
    '첨부한 이미지는 어린이집 월간 영양식단표다. 표의 모든 날짜 칸을 빠짐없이 옮겨 적어라.',
    '- 행: 오전간식, 점심, 오후간식. 한 칸에 여러 줄이면 줄마다 하나의 메뉴로 나눈다.',
    '- 메뉴 이름 뒤 숫자(쉼표로 구분)는 알레르기 번호다. 이름에서 떼어 allergens에 넣는다. 괄호 안 숫자도 같다(예: "빵(치즈빵1,2,5,6,16)" → name "빵(치즈빵)", allergens [1,2,5,6,16]).',
    '- 줄바꿈으로 번호가 다음 줄에 이어지면 앞 메뉴에 합친다.',
    '- 추측하지 마라. 확실히 읽지 못한 글자나 번호는 unreadable에 적는다.',
    '- 식단이 없는 날(공휴일, 성탄절 등)은 closed=true, 메뉴는 빈 배열.',
    '- "원산지 표기" 칸은 그 날 origin에 글자 그대로 적는다.',
    '- 하단 "알레르기 유발식품" 번호표 전체를 legend에 적는다.',
    hint ? `- 참고: ${hint}` : '',
  ].filter(Boolean).join('\n');
}
