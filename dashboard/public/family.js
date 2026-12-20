export const family = [
  {id:'jinjin', name:'진솔', room:'진솔이 집', avatar:'👧', color:'peach'},
  {id:'jinhwi', name:'진휘', room:'진휘 집', avatar:'👶', color:'mint'},
  {id:'mom', name:'엄마', room:'엄마 방', avatar:'👩', color:'lavender'},
  {id:'dad', name:'아빠', room:'아빠 방', avatar:'👨', color:'blue'},
];

const school = [[0,'꿈나라 💤'],[7,'어린이집 갈 시간'],[9,'신나게 노는 중'],[12,'점심 먹는 중'],[14,'신나게 노는 중'],[17,'집에서 노는 중'],[19,'잠잘 준비 중'],[21,'꿈나라 💤']];
const work = [[0,'쉬는 중'],[7,'출근 준비 중'],[9,'일하는 중'],[12,'점심 먹는 중'],[14,'일하는 중'],[17,'집 가는 중'],[19,'가족과 함께'],[21,'쉬는 중']];
const schedules = {
  jinjin: [school, [[0,'꿈나라 💤'],[8,'놀러 갈 준비'],[10,'신나게 노는 중'],[19,'가족과 함께'],[21,'꿈나라 💤']]],
  jinhwi: [school.map(([hour, message]) => [hour, hour === 12 ? '낮잠 자는 중' : message]), [[0,'꿈나라 💤'],[8,'가족과 함께'],[12,'낮잠 자는 중'],[15,'신나게 노는 중'],[21,'꿈나라 💤']]],
  mom: [work, [[0,'쉬는 중'],[8,'느긋한 아침'],[11,'가족과 함께'],[21,'쉬는 중']]],
  dad: [work.map(([hour, message]) => [hour, hour === 7 ? '출근 중' : message]), [[0,'쉬는 중'],[8,'아침 준비 중'],[11,'가족과 함께'],[21,'쉬는 중']]],
};

const clock = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
export function seoulNow(now = new Date()) {
  const {year, month, day, hour, minute} = Object.fromEntries(clock.formatToParts(now).map(({type, value}) => [type, value]));
  const date = `${year}-${month}-${day}`;
  const utc = new Date(date);
  return {date, hour:Number(hour), minute:Number(minute), weekday:utc.getUTCDay(), dayIndex:Math.floor(+utc / 86400000)};
}

export function statusFor(id, time) {
  return schedules[id][time.weekday === 0 || time.weekday === 6 ? 1 : 0].findLast(([hour]) => hour <= time.hour)[1];
}

export const korean = [
 ['ㄱ','기차','🚂'],['ㄴ','나비','🦋'],['ㄷ','다람쥐','🐿️'],['ㄹ','리본','🎀'],['ㅁ','모자','👒'],['ㅂ','바나나','🍌'],['ㅅ','사과','🍎'],
 ['ㅇ','오리','🦆'],['ㅈ','자동차','🚗'],['ㅊ','치즈','🧀'],['ㅋ','코끼리','🐘'],['ㅌ','토끼','🐇'],['ㅍ','포도','🍇'],['ㅎ','하마','🦛'],
];
export const english = [
 ['Apple','🍎'],['Ball','⚽'],['Cat','🐱'],['Duck','🦆'],['Egg','🥚'],['Fish','🐟'],['Grapes','🍇'],['House','🏡'],['Ice','🧊'],
 ['Juice','🧃'],['Kite','🪁'],['Lion','🦁'],['Moon','🌙'],['Nest','🪺'],['Orange','🍊'],['Panda','🐼'],['Queen','👑'],['Rabbit','🐇'],
 ['Sun','☀️'],['Train','🚂'],['Umbrella','☂️'],['Violin','🎻'],['Whale','🐋'],['Xylophone','🎶'],['Yo-yo','🪀'],['Zebra','🦓'],
].map(([word, emoji]) => [word[0], word, emoji]);

// 오늘의 글자 영상: 언어별로 하루 3번, 섞은 순서를 다음 날에도 이어서 재생합니다.
export const studyLimit = 3;
// 한글이든 영어든 영상을 하나 틀면 둘 다 이만큼(분) 쉬어요.
export const studyCooldownMinutes = 10;
// 방 화면에는 안 읽은 편지와 최근 며칠 편지만 보이고, 읽은 지 오래된 편지는 자동으로 지워요(⭐ 보관 제외).
export const letterRecentDays = 3;
export const letterKeepDays = 30;
export const studyVideos = {
  ko: ['SEup-OklVTo', 'PN7iD8WRuHc', 'd6_7QR7PQqQ'],
  en: ['aPFvYmiwubw', 'tTtpHQ0J9ew', 'I_3mbra4dHU', 'FyAmqS9Fz3E'],
};

export const kids = ['jinjin', 'jinhwi'];
export const moods = [
  ['happy', '😊', '기뻐요', '#fff1c2'], ['love', '🥰', '사랑해요', '#ffe0e8'], ['sad', '😢', '슬퍼요', '#dcecff'],
  ['angry', '😠', '화나요', '#ffdcd6'], ['sleepy', '😴', '졸려요', '#e9e3fb'], ['scared', '😨', '무서워요', '#e3f1ec'],
];

// 상태 문장으로 작은 방 장면을 고릅니다. 맞는 장면이 없으면 집(거실)입니다.
export function activityFor(id, status, time) {
  const weekday = time.weekday > 0 && time.weekday < 6;
  if (/출근 준비/.test(status)) return 'home';
  if (/꿈나라|잠잘|자는|낮잠/.test(status)) return 'sleep';
  if (/어린이집 (갈|가는|오는)|등원|하원/.test(status)) return 'daycareRide';
  if (/출근|퇴근|집 가는|회사 가는/.test(status)) return 'commute';
  if (/일하는|회의/.test(status)) return 'work';
  if (/점심|저녁|아침 먹|아침 준비|밥|먹는/.test(status)) return 'eat';
  if (/어린이집/.test(status)) return 'daycare';
  if (/노는|놀이|놀러/.test(status)) return kids.includes(id) && weekday && time.hour >= 9 && time.hour < 17 ? 'daycare' : 'play';
  return 'home';
}

const hourLabel = hour => hour === 0 ? '밤 12시' : hour < 12 ? `오전 ${hour}시` : hour === 12 ? '낮 12시' : `오후 ${hour - 12}시`;
// 시간표에서 다음 일정을 찾습니다. 오늘 남은 일정이 없으면 내일 첫 일정입니다.
export function nextFor(id, time) {
  const table = weekday => schedules[id][weekday === 0 || weekday === 6 ? 1 : 0];
  const today = table(time.weekday).find(([hour]) => hour > time.hour);
  if (today) return `${hourLabel(today[0])} · ${today[1]}`;
  const tomorrow = table((time.weekday + 1) % 7).find(([hour]) => hour > 0);
  return tomorrow ? `내일 ${hourLabel(tomorrow[0])} · ${tomorrow[1]}` : '';
}

// 신나는 동요: 캐릭터별 유튜브 노래. lists는 앨범·재생목록(OLAK5uy_…, PL…), videos는 노래 하나씩입니다.
// 유튜브 뮤직 아티스트 채널의 '전체 업로드'(UU…)는 플레이어가 열어 주지 않는 경우가 많아 쓰지 않습니다.
export const musicMinutes = 10;
export const musicSources = [
  {id:'kongsuni', image:'/characters/kongsuni.webp', name:'콩순이', emoji:'👧', color:'#ffdde4', lists:['OLAK5uy_ldOWSyy8zVCTOqHnehGHw94xoZZ5OK-H0'], videos:[]},
  {id:'tayo', image:'/characters/tayo.webp', name:'타요', emoji:'🚌', color:'#d3ecfb', lists:[], videos:['jqvFoHFpMdc', 'Nb-LyFjQ-cU', 'zL3i8QgLd84', 'cX7hYULIWA8', 'UOEw819eSIE', 'nPW8aH0IwN4', 'B8bhfOINRNg', '7p3niXO8Qqk', 'EdId-tWuTSI', 'Hvbw5EL3E54', 'SdCl94D0HEQ', 'jpRhK0-o2ww', 'pEv2QX2O6lU', 'D0pr_W9wu7A']},
  {id:'titipo', image:'/characters/titipo.webp', name:'띠띠뽀', emoji:'🚂', color:'#ffe9cf', lists:['OLAK5uy_nX7SgzMhicS1tUAO6ptA1eVwTMCCgHVfs'], videos:[]},
];

// 쉬는 시간: 이 시간에는 화면 전체를 덮는 안내가 뜨고, 부모님 PIN으로만 닫을 수 있습니다.
export const quietTimes = [
  {start:'18:00', end:'19:30', icon:'🛁', title:'저녁 먹고 목욕할 시간이에요', message:'깨끗이 씻고 다시 만나요!'},
];
