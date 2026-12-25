// The three 4.2" kitchen/entrance labels (PSJ-420, 400×300, BWRY):
//   냉장고 ① 내일 준비   — tomorrow's daycare menu flags, weather and what the kids wear
//   냉장고 ② 아이 먹거리 — the kids' ready-to-eat and to-cook food, from the inventory ledger
//   현관 외출 점검       — today's umbrella, clothes, dust and "bring the soup" before leaving
// Builders are pure: data in, imagespec payload out. The last element is always the update time,
// so the job can compare content without it. "No flag" is never shown as safe, and a failed
// lookup is shown as a failure, not as "nothing".
import { dustFor, skyFor, textWidth, umbrellaFor } from './closet.mjs';

export const SCREEN_SIZE = { width: 400, height: 300 };
const W = SCREEN_SIZE.width;
const R = W - 8;               // right margin x
const BOLD = 'NotoSansKR-Bold.ttf';
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const DROP_OFF = 8, PICK_UP = 17;

const r = n => Math.round(n);
const deg = t => (t == null ? '-' : `${r(t)}°`);
export const md = day => { const d = new Date(`${day}T00:00:00Z`); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} (${WEEK[d.getUTCDay()]})`; };
export const isWeekend = day => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

const fit = (text, sizes, room) => sizes.find(sz => textWidth(text, sz) <= room) ?? sizes.at(-1);
/** Cut text with … so it fits `room` px at `size`. */
export function clip(text, size, room) {
  if (textWidth(text, size) <= room) return text;
  let out = '';
  for (const ch of text) { if (textWidth(out + ch + '…', size) > room) break; out += ch; }
  return out + '…';
}
const T = (value, x, y, size, more = {}) => ({ type: 'text', value, x, y, size, ...more });
const footer = updated => T(`갱신 ${updated}`, R, 286, 11, { anchor: 'rt' });

// ---------- models ----------

/**
 * Kids' clothes by "feels like" °C. Kids go in and out of daycare and nap there, so this runs
 * about one layer warmer than the adult table and names kids' items (내복, 모자, 여벌).
 */
export const KIDS_OUTFIT = [
  [-10, '내복 · 롱패딩 · 모자 · 장갑 · 목도리'],
  [-5, '내복 · 롱패딩 · 모자 · 장갑'],
  [0, '내복 · 두꺼운 패딩 · 모자'],
  [4, '내복 · 패딩'],
  [8, '기모 맨투맨 · 경량패딩'],
  [12, '맨투맨 · 경량패딩 또는 조끼'],
  [16, '긴팔 · 얇은 점퍼'],
  [20, '긴팔 · 가디건'],
  [24, '긴팔이나 반팔 · 얇은 겉옷'],
  [27, '반팔 · 얇은 긴바지'],
];
export function kidsOutfitFor(feels) {
  return (KIDS_OUTFIT.find(([limit]) => feels <= limit) ?? [null, '반팔 · 반바지 · 햇빛 모자'])[1];
}

/** Weather for the kids' day: drop-off and pick-up temperatures, clothes by the colder "feels like". */
export function kidsWeather(w) {
  if (!w) return null;
  const [sky, icon] = skyFor(w.code);
  const am = w.at(DROP_OFF), pm = w.at(PICK_UP);
  const feels = Math.min(...[am.feels, pm.feels].filter(v => v != null));
  return {
    sky, icon, max: r(w.max), min: r(w.min), am: am.temp, pm: pm.temp,
    outfit: kidsOutfitFor(Number.isFinite(feels) ? feels : w.min),
    // A big gap between morning and afternoon: pack a layer to take off or put back on.
    layer: w.max - w.min >= 10 && Number.isFinite(feels) && feels > 0,
    umbrella: umbrellaFor(w.pop, w.codes), dust: dustFor(w.pm10, w.pm25),
  };
}

const SOUP = /국|탕|찌개|죽|스프/;

/**
 * The daycare menu for one day, for the children who want alerts (kids.menu_alert).
 * status: off (weekend/closed) | unknown (no menu or unreadable) | flagged | none (no flag — not "safe").
 */
export function menuModel({ day, menuKids, alertKids, kidsFood }) {
  if (isWeekend(day)) return { status: 'off', text: '어린이집 쉬는 날' };
  const wanted = menuKids.filter(k => alertKids.some(a => a.id === k.child_id));
  if (!alertKids.length) return { status: 'none', kids: [] };
  if (!wanted.length) return { status: 'unknown', kids: alertKids.map(k => ({ child: k.name, allergy: k.allergy })), text: '식단표 없음' };
  if (wanted.every(k => k.closed)) return { status: 'off', text: '어린이집 쉬는 날' };
  const kids = wanted.filter(k => !k.closed).map(k => {
    const allergy = alertKids.find(a => a.id === k.child_id)?.allergy ?? '알레르기';
    if (k.unreadable) return { child: k.child, allergy, unknown: true, flagged: [] };
    const flagged = k.items.filter(i => i.verdict);
    return { child: k.child, allergy, flagged, soup: flagged.some(i => i.slot === 'lunch' && SOUP.test(i.name)) };
  });
  const status = kids.some(k => k.flagged.length) ? 'flagged' : kids.some(k => k.unknown) ? 'unknown' : 'none';
  // A soup the kids can take instead: ready soups at home, fridge first (no thawing).
  const alt = (kidsFood?.ready ?? []).filter(i => SOUP.test(i.name))
    .sort((a, b) => (a.location === '냉장' ? 0 : 1) - (b.location === '냉장' ? 0 : 1))[0];
  return { status, kids, alt: alt ? { name: alt.name, how: alt.location === '냉동' ? '해동' : '데우기', location: alt.location } : null };
}

// ---------- shared pieces ----------

function header(title, wx, payload) {
  payload.push(T(title, 10, 4, fit(title, [26, 24, 22], wx ? 240 : 380), { font: BOLD }));
  if (wx) {
    const temps = `${wx.max}°/${wx.min}°`;
    const size = fit(temps, [22, 20, 18], 110);
    payload.push(T(temps, R, 10, size, { anchor: 'rt', font: BOLD }));
    payload.push({ type: 'icon', value: wx.icon, x: R - textWidth(temps, size) - 40, y: 4, size: 34 });
  }
  payload.push({ type: 'line', x_start: 6, y_start: 44, x_end: W - 6, y_end: 44, fill: 'black', width: 2 });
}

/** Red box with white text lines; returns the y below it. */
function alertBox(lines, y, payload) {
  const h = lines.reduce((s, l) => s + l.size + 8, 8);
  payload.push({ type: 'rectangle', x_start: 6, y_start: y, x_end: W - 6, y_end: y + h, fill: 'red', outline: 'red', width: 1 });
  let cy = y + 5;
  for (const l of lines) { payload.push(T(clip(l.text, l.size, W - 28), 14, cy, l.size, { color: 'white', font: l.bold ? BOLD : undefined })); cy += l.size + 8; }
  return y + h + 6;
}
/** White box with a red outline: "could not check", distinct from "nothing". */
function checkBox(title, sub, y, payload) {
  payload.push({ type: 'rectangle', x_start: 6, y_start: y, x_end: W - 6, y_end: y + 62, fill: 'white', outline: 'red', width: 3 });
  payload.push(T(clip(title, 22, W - 32), 16, y + 6, 22, { color: 'red', font: BOLD }));
  payload.push(T(clip(sub, 16, W - 32), 16, y + 36, 16));
  return y + 68;
}

function menuBlock(menu, y, payload, { door = false } = {}) {
  if (menu.status === 'off') {
    payload.push(T(menu.text, 10, y + 4, 28, { font: BOLD }));
    return y + 44;
  }
  if (menu.status === 'unknown') {
    const names = menu.kids.map(k => k.child).join('·');
    return checkBox(`! ${names} 식단 확인 필요`, menu.text ?? '식단표를 읽지 못했어요 · 앱에서 확인', y, payload);
  }
  if (menu.status === 'none') {
    if (!menu.kids.length) return y;
    payload.push(T(`${menu.kids.map(k => k.child).join('·')} 식단 표시 없음`, 10, y + 2, 22, { font: BOLD }));
    payload.push(T('자동 판독 기준이에요 · 식단표도 확인', 10, y + 32, 15));
    return y + 56;
  }
  let cy = y;
  for (const k of menu.kids.filter(k => k.flagged.length)) {
    const items = k.flagged.map(i => `${i.slot_label} ${i.name}`).join(' · ');
    const title = door && k.soup ? `${k.child} 국 챙겨!` : `⚠ ${k.child} ${k.allergy} 메뉴`;
    cy = alertBox([{ text: title, size: door ? 30 : 24, bold: true }, { text: items, size: 18 }], cy, payload);
  }
  if (!door && menu.alt && menu.kids.some(k => k.soup)) {
    const t = `대체 국: ${menu.alt.name} (${menu.alt.location}) ${menu.alt.how}`;
    payload.push(T(clip(t, 19, W - 20), 10, cy, 19, { font: BOLD }));
    cy += 28;
  }
  return cy;
}

function weatherBlock(wx, y, payload, { off, big = false }) {
  if (!wx) return checkBox('! 날씨 확인 실패', '휴대폰 날씨를 확인하세요', y, payload);
  const times = off ? `아침 ${DROP_OFF}시 ${deg(wx.am)} · 저녁 ${PICK_UP}시 ${deg(wx.pm)}` : `등원 ${DROP_OFF}시 ${deg(wx.am)} · 하원 ${PICK_UP}시 ${deg(wx.pm)}`;
  const sizes = big ? [30, 28, 26, 24, 22, 20, 18] : [26, 24, 22, 20, 18];
  const clothes = `${wx.outfit}${wx.layer ? ' · 겉옷 챙기기' : ''}`;
  // Drop the "아이:" prefix rather than shrink a long line below 20px.
  const outfit = textWidth(`아이: ${clothes}`, 20) <= W - 20 ? `아이: ${clothes}` : clothes;
  const os = fit(outfit, sizes, W - 20);
  payload.push(T(outfit, 10, y, os, { font: BOLD }));
  y += os + 10;
  payload.push(T(times, 10, y, fit(times, [19, 18, 17, 16], W - 20)));
  y += 28;
  const um = wx.umbrella, du = wx.dust;
  const ss = fit(`${um.text}   ${du.text}`, [19, 18, 17, 16, 15], W - 20);
  payload.push(T(um.text, 10, y, ss, { color: um.alert ? 'red' : 'black', font: um.alert ? BOLD : undefined }));
  payload.push(T(du.text + (du.alert ? ' · 마스크' : ''), R, y, ss, { anchor: 'rt', color: du.alert ? 'red' : 'black', font: du.alert ? BOLD : undefined }));
  return y + ss + 8;
}

// ---------- screens ----------

/** 냉장고 ①: tomorrow. */
export function prepPayload({ day, weather, menu }, updated) {
  const p = [];
  const wx = kidsWeather(weather);
  header(`내일 ${md(day)}`, wx, p);
  let y = menuBlock(menu, 52, p);
  y = menu.status === 'off' ? y + 4 : Math.max(y + 4, 150);
  p.push({ type: 'line', x_start: 6, y_start: y, x_end: W - 6, y_end: y, fill: 'black', width: 1 });
  weatherBlock(wx, y + 8, p, { off: menu.status === 'off' });
  p.push(footer(updated));
  return p;
}

/** 현관: the day you are leaving for (today before noon, tomorrow after). */
export function doorPayload({ day, today, weather, menu }, updated) {
  const p = [];
  const wx = kidsWeather(weather);
  header(day === today ? `${md(day)} 외출` : `내일 ${md(day)} 외출`, wx, p);
  let y = 52;
  if (wx?.umbrella.alert) {
    p.push(T(`☂ ${wx.umbrella.text}`, 10, y, 32, { font: BOLD, color: 'red' }));
    y += 46;
  }
  y = menuBlock(menu, y, p, { door: true });
  y = menu.status === 'off' ? y + 4 : Math.max(y + 4, wx?.umbrella.alert ? 170 : 150);
  p.push({ type: 'line', x_start: 6, y_start: y, x_end: W - 6, y_end: y, fill: 'black', width: 1 });
  weatherBlock(wx, y + 8, p, { off: menu.status === 'off', big: true });
  p.push(footer(updated));
  return p;
}

const qtyText = i => {
  if (i.qty == null) return i.status ?? '';
  const n = Number.isInteger(i.qty) ? i.qty : Math.round(i.qty * 10) / 10;
  return `${n}${(i.unit ?? '').replace(/분$/, '')}`;
};

/** 냉장고 ②: what the kids can eat now and what needs cooking, from the ledger. */
export function kidsPayload(food, updated) {
  const p = [];
  header('아이들 먹을 것', null, p);
  p.push(T(md(food.today), R, 12, 18, { anchor: 'rt' }));
  const sections = [['바로 데우기', food.ready], ['바로 조리하기', food.cook]].filter(([, items]) => items.length);
  if (!sections.length) {
    p.push(T('아이 먹거리 재고 없음', 10, 80, 28, { font: BOLD }));
    p.push(T('아이패드 재고 화면에서 등록하세요', 10, 124, 18));
    p.push(footer(updated));
    return p;
  }
  const first = new Set(food.eat_first);
  const hasFirst = [...food.ready, ...food.cook].some(i => first.has(i.lot_id));
  const rowsTotal = sections.length === 2 ? 5 : hasFirst ? 5 : 6;
  const cookLen = food.cook.length, readyLen = food.ready.length;
  const readyRows = sections.length === 2 ? Math.min(readyLen, rowsTotal - Math.min(cookLen, 2)) : rowsTotal;
  const rows = { '바로 데우기': readyRows, '바로 조리하기': sections.length === 2 ? rowsTotal - readyRows : rowsTotal };
  let y = 52;
  for (const [label, items] of sections) {
    const lw = textWidth(label, 15) + 14;
    p.push({ type: 'rectangle', x_start: 8, y_start: y, x_end: 8 + lw, y_end: y + 22, fill: 'black', outline: 'black', width: 1 });
    p.push(T(label, 15, y + 1, 15, { color: 'white', font: BOLD }));
    y += 28;
    const n = rows[label];
    const shown = items.length > n ? items.slice(0, n - 1) : items;
    for (const i of shown) {
      const q = qtyText(i);
      const qw = textWidth(q, 21);
      const where = i.location ?? '';
      const ww = where ? textWidth(where, 15) + 10 : 0;
      p.push(T(q, R, y, 21, { anchor: 'rt', font: BOLD }));
      if (where) p.push(T(where, R - qw - 8, y + 5, 15, { anchor: 'rt' }));
      p.push(T(clip(i.name, 23, R - qw - ww - 24), 12, y - 2, 23, { color: first.has(i.lot_id) ? 'red' : 'black', font: first.has(i.lot_id) ? BOLD : undefined }));
      y += 29;
    }
    if (items.length > n) {
      const rest = items.slice(n - 1);
      const t = `외 ${rest.length}개: ${rest.map(i => `${i.name} ${qtyText(i)}`).join(' · ')}`;
      p.push(T(clip(t, 17, W - 24), 12, y + 2, 17));
      y += 29;
    }
  }
  const firstItems = [...food.ready, ...food.cook].filter(i => first.has(i.lot_id));
  if (firstItems.length) {
    p.push({ type: 'line', x_start: 6, y_start: 258, x_end: W - 6, y_end: 258, fill: 'black', width: 1 });
    const t = `▶ ${firstItems.map(i => i.name).join(' · ')} 먼저 먹기`;
    p.push(T(clip(t, 22, 300), 10, 262, 22, { font: BOLD, color: 'red' }));
  }
  p.push(footer(updated));
  return p;
}
