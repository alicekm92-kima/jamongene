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
