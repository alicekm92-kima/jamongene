// 옷방 ESL (PSJ-266, 296×152, BWRY): one day's weather and what adults should wear.
// The screen distinguishes "no data" from "could not fetch" and never shows stale data as current.

export const CLOSET_SIZE = { width: 296, height: 152 };
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const COMMUTE = { out: 8, back: 19 };

const SKY = [
  [[0, 1], '맑음', 'mdi:weather-sunny'], [[2], '구름 조금', 'mdi:weather-partly-cloudy'], [[3], '흐림', 'mdi:weather-cloudy'],
  [[45, 48], '안개', 'mdi:weather-fog'], [[51, 53, 55, 56, 57], '이슬비', 'mdi:weather-rainy'],
  [[61, 63, 65, 66, 67, 80, 81, 82], '비', 'mdi:weather-pouring'], [[71, 73, 75, 77, 85, 86], '눈', 'mdi:weather-snowy'],
  [[95, 96, 99], '뇌우', 'mdi:weather-lightning'],
];
/** [label, mdi icon] for a WMO weather code. */
export const skyFor = code => { const f = SKY.find(([codes]) => codes.includes(code)); return f ? [f[1], f[2]] : ['날씨', 'mdi:weather-partly-cloudy']; };
const SNOW = new Set([71, 73, 75, 77, 85, 86]);

/** Outfit by the colder of the two commute "feels like" temperatures (Korean 기온별 옷차림 table). */
export function outfitFor(feels) {
  const table = [
    [-10, '롱패딩 · 목도리 · 장갑'], [-4, '롱패딩 · 목도리'], [0, '패딩 · 목도리'], [4, '패딩 또는 두꺼운 코트'],
    [8, '코트 · 니트'], [11, '트렌치코트 · 니트'], [16, '가벼운 자켓 · 가디건'], [19, '얇은 가디건 · 긴팔'],
    [22, '긴팔 · 얇은 셔츠'], [27, '반팔 · 얇은 셔츠'],
  ];
  return (table.find(([limit]) => feels <= limit) ?? [null, '반팔 · 반바지'])[1];
}

export function umbrellaFor(pop, codes) {
  if (codes.some(c => SNOW.has(c)) && pop >= 40) return { text: '눈 · 우산 챙기기', alert: true };
  if (pop >= 60) return { text: `우산 챙기기 ${pop}%`, alert: true };
  if (pop >= 30) return { text: `작은 우산 ${pop}%`, alert: false };
  return { text: '우산 필요 없음', alert: false };
}

/** Korean grade from the worse of PM10 / PM2.5 (환경부 기준). null = could not check. */
export function dustFor(pm10, pm25) {
  if (pm10 == null && pm25 == null) return { text: '미세먼지 확인 불가', alert: false };
  const g10 = pm10 == null ? 0 : pm10 <= 30 ? 0 : pm10 <= 80 ? 1 : pm10 <= 150 ? 2 : 3;
  const g25 = pm25 == null ? 0 : pm25 <= 15 ? 0 : pm25 <= 35 ? 1 : pm25 <= 75 ? 2 : 3;
  const g = Math.max(g10, g25);
  return { text: ['미세먼지 좋음', '미세먼지 보통', '미세먼지 나쁨', '미세먼지 매우나쁨'][g], alert: g >= 2 };
}

/** Which day to show: after 18:00 the closet shows tomorrow (clothes for the next morning). */
export function closetDay(nowSeoul) {
  const [day, time] = [nowSeoul.slice(0, 10), Number(nowSeoul.slice(11, 13))];
  if (time < 18) return day;
  const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const r = n => Math.round(n);
const md = day => { const d = new Date(`${day}T00:00:00Z`); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} (${WEEK[d.getUTCDay()]})`; };

export function closetModel(w) {
  const sky = SKY.find(([codes]) => codes.includes(w.code)) ?? [[], '날씨', 'mdi:weather-partly-cloudy'];
  const out = w.at(COMMUTE.out), back = w.at(COMMUTE.back);
  const feels = Math.min(...[out.feels, back.feels].filter(v => v != null));
  const outfit = Number.isFinite(feels) ? outfitFor(feels) : outfitFor(w.min);
  const swing = w.max - w.min >= 10;
  return {
    date: md(w.day), sky: sky[1], icon: sky[2], max: r(w.max), min: r(w.min),
    commute: `출근 ${COMMUTE.out}시 ${fmt(out.temp)} · 퇴근 ${COMMUTE.back}시 ${fmt(back.temp)}`,
    outfit, swing, umbrella: umbrellaFor(w.pop, w.codes), dust: dustFor(w.pm10, w.pm25),
  };
}
const fmt = t => (t == null ? '-' : `${r(t)}°`);

/** Rough rendered width in px for NotoSansKR: Hangul ≈ 1em, everything else ≈ 0.55em. */
export function textWidth(text, size) {
  let w = 0;
  for (const ch of text) w += /[\u3131-\uD79D]/.test(ch) ? size : 0.55 * size;
  return w;
}
const fit = (text, sizes, room) => sizes.find(sz => textWidth(text, sz) <= room) ?? sizes.at(-1);

/** imagespec payload for ble_esl. `updated` is HH:MM. */
export function closetPayload(m, updated) {
  const red = 'red';
  const bottom = fit(`${m.umbrella.text}   ${m.dust.text}`, [15, 14, 13, 12], 280);
  // Temperatures lead; the outfit is a one-line hint under the rule.
  return [
    { type: 'text', value: m.date, x: 8, y: 4, size: 18, font: 'NotoSansKR-Bold.ttf' },
    { type: 'icon', value: m.icon, x: 6, y: 30, size: 22 },
    { type: 'text', value: m.sky + (m.swing ? ' · 일교차 큼' : ''), x: 32, y: 32, size: 15 },
    {
      type: 'rich_text', x: 288, y: 28, size: 30, align: 'right', spans: [
        { text: `${m.max}°`, size: 50, font: 'NotoSansKR-Bold.ttf', color: m.max >= 30 ? red : 'black' },
        { text: ' / ', size: 22 },
        { text: `${m.min}°`, size: 30, color: m.min <= -10 ? red : 'black' },
      ],
    },
    { type: 'text', value: m.commute, x: 8, y: 58, size: fit(m.commute, [17, 16, 15], 280) },
    { type: 'line', x_start: 6, y_start: 83, x_end: 290, y_end: 83, fill: 'black', width: 2 },
    { type: 'text', value: m.outfit, x: 8, y: 90, size: fit(m.outfit, [20, 18, 16], 280), font: 'NotoSansKR-Bold.ttf' },
    { type: 'text', value: m.umbrella.text, x: 8, y: 122, size: bottom, color: m.umbrella.alert ? red : 'black' },
    { type: 'text', value: m.dust.text, x: 288, y: 122, size: bottom, anchor: 'rt', color: m.dust.alert ? red : 'black' },
    { type: 'text', value: updated, x: 288, y: 140, size: 10, anchor: 'rt' },
  ];
}

/** Shown when the forecast could not be fetched and the screen would otherwise be stale. */
export function closetFailurePayload(day, updated) {
  return [
    { type: 'text', value: md(day), x: 8, y: 4, size: 22, font: 'NotoSansKR-Bold.ttf' },
    { type: 'rectangle', x_start: 6, y_start: 42, x_end: 290, y_end: 118, fill: 'white', outline: 'red', width: 3 },
    { type: 'text', value: '! 날씨 확인 실패', x: 16, y: 52, size: 24, font: 'NotoSansKR-Bold.ttf', color: 'red' },
    { type: 'text', value: '휴대폰 날씨를 확인하세요', x: 16, y: 86, size: 17 },
    { type: 'text', value: updated, x: 288, y: 140, size: 10, anchor: 'rt' },
  ];
}
