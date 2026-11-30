import { minimeSprite } from './minime.js';
const ns = 'http://www.w3.org/2000/svg';
// 아이소메트릭 좌표: u는 오른쪽 아래, v는 왼쪽 아래, h는 높이 (방 크기 80×80, 벽 높이 90)
const P = (u, v, h = 0) => [100 + u - v, 100 + (u + v) / 2 - h];
const pts = list => list.map(p => p.join(',')).join(' ');
function el(tag, attrs, parent) {
  const node = document.createElementNS(ns, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent?.append(node);
  return node;
}
function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map(x => Math.max(0, Math.min(255, Math.round(x * amount))));
  return '#' + c.map(x => x.toString(16).padStart(2, '0')).join('');
}
function box(g, u, v, du, dv, h, color, z = 0) {
  el('polygon', {points: pts([P(u + du, v, z), P(u + du, v + dv, z), P(u + du, v + dv, z + h), P(u + du, v, z + h)]), fill: shade(color, .78)}, g);
  el('polygon', {points: pts([P(u, v + dv, z), P(u + du, v + dv, z), P(u + du, v + dv, z + h), P(u, v + dv, z + h)]), fill: shade(color, .9)}, g);
  el('polygon', {points: pts([P(u, v, z + h), P(u + du, v, z + h), P(u + du, v + dv, z + h), P(u, v + dv, z + h)]), fill: color}, g);
}
// 벽 위의 사각형: 왼쪽 벽은 u=0 평면(v,h), 오른쪽 벽은 v=0 평면(u,h)
const leftRect = (g, v, h, dv, dh, fill, extra = {}) => el('polygon', {points: pts([P(0, v, h), P(0, v + dv, h), P(0, v + dv, h + dh), P(0, v, h + dh)]), fill, ...extra}, g);
const rightRect = (g, u, h, du, dh, fill, extra = {}) => el('polygon', {points: pts([P(u, 0, h), P(u + du, 0, h), P(u + du, 0, h + dh), P(u, 0, h + dh)]), fill, ...extra}, g);
const floorRect = (g, u, v, du, dv, fill) => el('polygon', {points: pts([P(u, v), P(u + du, v), P(u + du, v + dv), P(u, v + dv)]), fill}, g);

function person(g, id, u, v, {lying = false, z = 0} = {}) {
  const sprite = minimeSprite(id, 's');
  const [x, y] = P(u, v, z);
  if (lying) {
    const holder = el('g', {transform: `rotate(-62 ${x} ${y - 10})`}, g);
    for (const [k, val] of Object.entries({x: x - 13, y: y - 37, width: 26, height: 39})) sprite.setAttribute(k, val);
    holder.append(sprite);
  } else {
    for (const [k, val] of Object.entries({x: x - 17, y: y - 50, width: 34, height: 51})) sprite.setAttribute(k, val);
    g.append(sprite);
  }
}

const scenes = {
  sleep: {walls: ['#5f6cab', '#4f5b98'], floor: '#a99cc9', draw(g, id, adult) {
    leftRect(g, 22, 44, 30, 28, '#2c3566', {stroke: '#e8d7a8', 'stroke-width': 2});
    el('circle', {cx: P(0, 37, 60)[0], cy: P(0, 37, 60)[1], r: 6, fill: '#fff3b0'}, g);
    for (const [u, h] of [[20, 70], [45, 55], [62, 74], [32, 40]]) { const [x, y] = P(u, 0, h); el('circle', {cx: x, cy: y, r: 1.6, fill: '#fff3b0'}, g); }
    box(g, 8, 26, 50, 36, 10, '#d9a46c');
    box(g, 8, 26, 50, 36, 6, '#f6c6d4', 10);
    box(g, 10, 28, 12, 32, 5, '#ffffff', 16);
    person(g, id, 24, 46, {lying: true, z: 14});
    const [x, y] = P(30, 30, 50); el('text', {x, y, 'font-size': 14, 'font-weight': 900, fill: '#fff3b0'}, g).textContent = 'Zz';
  }},
  play: {walls: ['#ffd9e2', '#ffc5d3'], floor: '#fff1d6', draw(g, id) {
    el('polygon', {points: pts([P(20, 20), P(62, 20), P(62, 62), P(20, 62)]), fill: '#cdeefd'}, g);
    rightRect(g, 18, 40, 40, 30, '#fff', {stroke: '#f2a3b8', 'stroke-width': 2});
    for (const [u, c] of [[22, '#ff8fa3'], [34, '#8fd3e8'], [46, '#ffd166']]) rightRect(g, u, 46, 8, 10, c);
    person(g, id, 30, 30);
    box(g, 50, 52, 12, 12, 10, '#ff6b6b'); box(g, 52, 54, 9, 9, 9, '#4dabf7', 10); box(g, 62, 40, 10, 10, 10, '#ffd43b');
    const [bx, by] = P(28, 66); el('circle', {cx: bx, cy: by - 7, r: 7, fill: '#69db7c'}, g);
    leftRect(g, 18, 50, 26, 22, '#fff', {stroke: '#f2a3b8', 'stroke-width': 2});
  }},
  eat: {walls: ['#d9a46c', '#c48a52'], floor: '#efe0c8', draw(g, id) {
    for (let i = 8; i < 80; i += 16) { el('line', {x1: P(i, 0)[0], y1: P(i, 0)[1], x2: P(i, 80)[0], y2: P(i, 80)[1], stroke: '#e0ccae', 'stroke-width': 1}, g); el('line', {x1: P(0, i)[0], y1: P(0, i)[1], x2: P(80, i)[0], y2: P(80, i)[1], stroke: '#e0ccae', 'stroke-width': 1}, g); }
    box(g, 4, 4, 70, 14, 22, '#b9784a');
    box(g, 4, 4, 70, 4, 18, '#a8663c', 22);
    box(g, 30, 30, 30, 22, 18, '#8a5a3a');
    const [px, py] = P(40, 40, 18); el('ellipse', {cx: px, cy: py, rx: 9, ry: 4.5, fill: '#fff'}, g); el('ellipse', {cx: px, cy: py - 1, rx: 5, ry: 2.5, fill: '#ffd166'}, g);
    const [qx, qy] = P(50, 44, 18); el('ellipse', {cx: qx, cy: qy, rx: 6, ry: 3, fill: '#fff'}, g); el('ellipse', {cx: qx, cy: qy - 2, rx: 4, ry: 2.5, fill: '#f6f6f6', stroke: '#ddd'}, g);
    box(g, 62, 58, 10, 10, 12, '#a8663c');
    box(g, 6, 62, 10, 10, 10, '#c8743a'); const [tx, ty] = P(11, 67, 18); el('circle', {cx: tx, cy: ty - 4, r: 8, fill: '#5fb36b'}, g);
    person(g, id, 44, 66);
  }},
  daycareRide: {outdoor: true, walls: ['#cdeefd', '#bfe6fa'], floor: '#cfd3dc', draw(g, id) { outdoorBase(g); bus(g, '#ffd43b', '어린이집'); person(g, id, 24, 66); }},
  commute: {outdoor: true, walls: ['#cdeefd', '#bfe6fa'], floor: '#cfd3dc', draw(g, id) {
    outdoorBase(g);
    for (const [u, h, w] of [[8, 46, 12], [24, 58, 10], [40, 40, 14]]) rightRect(g, u, 0, w, h, '#a9b8d4');
    bus(g, '#4dabf7', '');
    person(g, id, 24, 66);
  }},
  daycare: {walls: ['#fff0b3', '#ffe38a'], floor: '#d4efc4', draw(g, id) {
    for (const [i, c] of ['#ff8fa3', '#ffd166', '#8fd3e8', '#b8e6b0'].entries()) { const r = 30 - i * 5; const [cx, cy] = P(0, 40, 50); el('path', {d: `M ${cx - r * .9} ${cy + r * .25} Q ${cx} ${cy - r * .9} ${cx + r * .9} ${cy - r * .7}`, stroke: c, 'stroke-width': 4, fill: 'none'}, g); }
    rightRect(g, 20, 42, 40, 26, '#fff', {stroke: '#f0b84a', 'stroke-width': 2});
    const [lx, ly] = P(40, 0, 58); el('text', {x: lx - 14, y: ly + 10, 'font-size': 10, 'font-weight': 900, fill: '#e07a3a'}, g).textContent = 'ㄱㄴㄷ';
    box(g, 44, 34, 26, 18, 12, '#ffb3a7');
    box(g, 48, 38, 6, 6, 6, '#4dabf7', 12); box(g, 58, 40, 6, 6, 6, '#ff6b6b', 12);
    box(g, 10, 58, 8, 8, 8, '#8fd3e8'); box(g, 60, 64, 8, 8, 8, '#ffd166');
    person(g, id, 30, 44);
  }},
  home: {walls: ['#ffe9c7', '#ffdcae'], floor: '#e8c49a', draw(g, id) {
    for (let i = 10; i < 80; i += 10) el('line', {x1: P(i, 0)[0], y1: P(i, 0)[1], x2: P(i, 80)[0], y2: P(i, 80)[1], stroke: '#d9ae7e', 'stroke-width': 1}, g);
    leftRect(g, 20, 40, 34, 30, '#cdeefd', {stroke: '#fff', 'stroke-width': 3});
    rightRect(g, 28, 46, 22, 18, '#fff', {stroke: '#e5a46a', 'stroke-width': 2});
    el('polygon', {points: pts([P(24, 30), P(62, 30), P(62, 62), P(24, 62)]), fill: '#ffd0dc'}, g);
    box(g, 6, 6, 60, 16, 10, '#8fc9e8'); box(g, 6, 6, 60, 5, 20, '#7bb9da', 10);
    box(g, 6, 58, 12, 16, 16, '#c98f52'); box(g, 9, 62, 3, 10, 12, '#3d4456', 16);
    box(g, 66, 62, 9, 9, 10, '#c8743a'); const [tx, ty] = P(70, 66, 18); el('circle', {cx: tx, cy: ty - 5, r: 9, fill: '#5fb36b'}, g);
    person(g, id, 44, 44);
  }},
  work: {walls: ['#dbe3f0', '#c8d2e6'], floor: '#eef1f6', draw(g, id) {
    leftRect(g, 18, 40, 40, 34, '#bfe7ff', {stroke: '#fff', 'stroke-width': 3});
    for (const [v, h] of [[22, 18], [32, 26], [44, 14]]) leftRect(g, v, 40, 8, h, '#8fa6c9');
    box(g, 6, 24, 30, 46, 22, '#e9edf3');
    box(g, 14, 36, 4, 22, 18, '#3d4456', 22); box(g, 15, 37, 2, 20, 14, '#9fd7f7', 24);
    box(g, 40, 40, 14, 14, 14, '#6b7a99');
    box(g, 62, 6, 10, 10, 10, '#c8743a'); const [tx, ty] = P(67, 11, 18); el('circle', {cx: tx, cy: ty - 6, r: 10, fill: '#5fb36b'}, g);
    person(g, id, 50, 62);
  }},
};
function outdoorBase(g) {
  for (const [u, h] of [[20, 70], [50, 62]]) { const [x, y] = P(u, 0, h); el('ellipse', {cx: x, cy: y, rx: 12, ry: 5, fill: '#fff'}, g); }
  const [cx, cy] = P(0, 40, 68); el('ellipse', {cx, cy, rx: 10, ry: 4, fill: '#fff'}, g);
  floorRect(g, 0, 52, 80, 28, '#e9e2d4');
  for (let u = 6; u < 80; u += 14) floorRect(g, u, 36, 7, 12, '#ffffff');
}
function bus(g, color, label) {
  box(g, 6, 8, 64, 22, 30, color);
  for (let u = 12; u < 64; u += 12) el('polygon', {points: pts([P(u, 30, 14), P(u + 8, 30, 14), P(u + 8, 30, 24), P(u, 30, 24)]), fill: '#e8f6ff'}, g);
  for (const u of [16, 56]) { const [x, y] = P(u, 30, 0); el('circle', {cx: x, cy: y, r: 5, fill: '#3d4456'}, g); }
  if (label) { const [x, y] = P(36, 30, 8); el('text', {x: x - 14, y: y + 4, 'font-size': 8, 'font-weight': 900, fill: '#7a5b00', transform: `rotate(26 ${x} ${y})`}, g).textContent = label; }
}

export function roomScene(kind, id) {
  const scene = scenes[kind] || scenes.home;
  const svg = el('svg', {viewBox: '0 0 200 200', class: 'iso-room', 'aria-hidden': 'true'});
  const g = el('g', {}, svg);
  const [L, R] = scene.walls;
  el('polygon', {points: pts([P(0, 80, 0), P(80, 80, 0), P(80, 0, 0)].concat([P(80, 0, -8), P(80, 80, -8), P(0, 80, -8)])), fill: shade(scene.floor, .7)}, g);
  el('polygon', {points: pts([P(0, 80, -8), P(80, 80, -8), P(80, 80, 0), P(0, 80, 0)]), fill: shade(scene.floor, .8)}, g);
  el('polygon', {points: pts([P(0, 80, 90), P(0, 0, 90), P(0, 0, 0), P(0, 80, 0)]), fill: L}, g);
  el('polygon', {points: pts([P(0, 0, 90), P(80, 0, 90), P(80, 0, 0), P(0, 0, 0)]), fill: R}, g);
  el('polygon', {points: pts([P(0, 0), P(80, 0), P(80, 80), P(0, 80)]), fill: scene.floor}, g);
  if (!scene.outdoor) {
    el('polygon', {points: pts([P(0, 80, 90), P(0, 0, 90), P(80, 0, 90), P(80, 0, 84), P(4, 0, 84), P(4, 80, 84)]), fill: shade(R, .75)}, g);
    el('line', {x1: P(0, 0, 0)[0], y1: P(0, 0, 0)[1], x2: P(0, 0, 90)[0], y2: P(0, 0, 90)[1], stroke: shade(L, .85), 'stroke-width': 1.5}, g);
  }
  scene.draw(g, id);
  return svg;
}
