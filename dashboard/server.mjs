import { createServer } from 'node:http';
import { createReadStream, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, open as openFile, readdir, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { family, kids, letterKeepDays, moods, musicSources, seoulNow, statusFor, studyCooldownMinutes, studyLimit, studyVideos } from './public/family.js';

const root = dirname(fileURLToPath(import.meta.url));
const data = resolve(process.env.DASHBOARD_DATA_DIR || join(root, 'data'));
const files = join(data, 'files');
mkdirSync(files, {recursive:true, mode:0o700});
const db = new DatabaseSync(join(data, 'family.sqlite'));
db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS letters(id TEXT PRIMARY KEY, sender TEXT, recipient TEXT, mime TEXT, created TEXT, read TEXT);
  CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, album TEXT, title TEXT, mime TEXT, captured TEXT);
  CREATE TABLE IF NOT EXISTS overrides(member TEXT PRIMARY KEY, message TEXT, expires TEXT);
  CREATE TABLE IF NOT EXISTS rules(kind TEXT PRIMARY KEY, start TEXT, end TEXT, limit_count INTEGER);
  CREATE TABLE IF NOT EXISTS usage(day TEXT, kind TEXT, count INTEGER, PRIMARY KEY(day,kind));
  CREATE TABLE IF NOT EXISTS study(lang TEXT PRIMARY KEY, queue TEXT, pos INTEGER, last TEXT);
  CREATE TABLE IF NOT EXISTS moods(member TEXT PRIMARY KEY, mood TEXT, day TEXT);
  CREATE TABLE IF NOT EXISTS imports(source TEXT PRIMARY KEY, media TEXT, imported TEXT);
  CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY, value TEXT);
  INSERT OR IGNORE INTO rules VALUES ('music','08:00','20:00',3),('call','09:00','19:00',2);
`);
// 보관(⭐) 표시 칸은 기존 데이터베이스에 없으면 추가합니다.
if (!db.prepare('PRAGMA table_info(letters)').all().some(column => column.name === 'starred')) db.exec('ALTER TABLE letters ADD COLUMN starred INTEGER DEFAULT 0');
const ids = new Set(family.map(member => member.id));
const pin = process.env.DASHBOARD_PIN || '';
const sessions = new Map();
let failures = [];
const nowISOString = () => new Date().toISOString();
const error = (status, message) => Object.assign(new Error(message), {status});
const requireInput = (condition, message) => {if (!condition) throw error(400, message);};
const callUrl = (() => {
  if (!process.env.DASHBOARD_CALL_URL) return null;
  const url = new URL(process.env.DASHBOARD_CALL_URL);
  if (url.protocol !== 'https:') throw new Error('DASHBOARD_CALL_URL must use HTTPS');
  return url.href;
})();
const staticTypes = {
  '/':'text/html; charset=utf-8', '/index.html':'text/html; charset=utf-8',
  '/app.js':'text/javascript; charset=utf-8','/family.js':'text/javascript; charset=utf-8',
  '/minime.js':'text/javascript; charset=utf-8','/rooms.js':'text/javascript; charset=utf-8','/player.js':'text/javascript; charset=utf-8','/draw.js':'text/javascript; charset=utf-8',
  '/styles.css':'text/css; charset=utf-8','/sw.js':'text/javascript; charset=utf-8',
  '/characters/kongsuni.webp':'image/webp','/characters/tayo.webp':'image/webp','/characters/titipo.webp':'image/webp',
  '/manifest.webmanifest':'application/manifest+json', '/icon.png':'image/png','/icon-512.png':'image/png','/meadow.webp':'image/webp',
};
const audio = new Set(['audio/webm','audio/mp4','audio/mpeg','audio/ogg','audio/wav','audio/aac','audio/x-m4a']);
// 녹음 파일의 실제 형식을 앞부분 바이트로 알아냅니다. 기기마다 형식 이름을 다르게 붙여도(예: video/webm) 저장할 수 있게 합니다.
function recordingType(bytes) {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))) return 'audio/webm';
  if (bytes.toString('latin1',4,8) === 'ftyp') return 'audio/mp4';
  if (bytes.toString('latin1',0,4) === 'OggS') return 'audio/ogg';
  if (bytes.toString('latin1',0,4) === 'RIFF') return 'audio/wav';
  if (bytes.toString('latin1',0,3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return null;
}
const albumMedia = new Set(['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime']);
const assets = new Map();
for (const [url, type] of Object.entries(staticTypes)) {
  assets.set(url, {type, bytes: readFileSync(join(root, 'public', url === '/' ? 'index.html' : url.slice(1)))});
}
// 글꼴은 public/fonts 아래 파일을 모두 제공합니다. 내용이 바뀌지 않으므로 오래 캐시합니다.
for (const entry of readdirSync(join(root,'public','fonts'),{recursive:true})) {
  const type = entry.endsWith('.woff2') ? 'font/woff2' : entry.endsWith('.css') ? 'text/css; charset=utf-8' : null;
  if (type) assets.set(`/fonts/${entry.split('\\').join('/')}`,{type, bytes:readFileSync(join(root,'public','fonts',entry)), immutable:entry.endsWith('.woff2')});
}
// 배포 버전: 화면 파일 내용으로 만든 짧은 해시입니다. 페이지와 모듈 주소에 ?v=버전을 붙여서
// 브라우저·서비스 워커·Cloudflare 어디에도 예전 파일이 남아 있지 않게 합니다.
const version = createHash('sha256').update(Buffer.concat([...assets.values()].map(asset => asset.bytes))).digest('hex').slice(0,10);
for (const [url, asset] of assets) {
  if (url === '/' || url === '/index.html') {
    asset.bytes = Buffer.from(asset.bytes.toString('utf8').replace(/(href|src)="(\/(?:styles\.css|app\.js|fonts\/fonts\.css))"/g,`$1="$2?v=${version}"`));
  } else if (url.endsWith('.js') && url !== '/sw.js') {
    asset.bytes = Buffer.from(asset.bytes.toString('utf8').replace(/from '(\.\/[\w-]+\.js)'/g,`from '$1?v=${version}'`));
  }
}

function json(res, body, status = 200) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(body));
}
async function read(req, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw error(413,'파일이 너무 커요.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function input(req) {
  const parsed = JSON.parse(await read(req, 8192));
  requireInput(parsed && typeof parsed === 'object' && !Array.isArray(parsed),'입력값을 확인해 주세요.');
  return parsed;
}
function parent(req) {
  const token = req.headers.authorization?.match(/^Bearer ([a-f\d-]+)$/)?.[1];
  if ((sessions.get(token) || 0) <= Date.now()) throw error(401,'부모님 PIN을 입력해 주세요.');
}
function inAllowedWindow(rule, time) {
  const clockTime = `${String(time.hour).padStart(2,'0')}:${String(time.minute).padStart(2,'0')}`;
  return rule.start === rule.end || (rule.start < rule.end
    ? clockTime >= rule.start && clockTime < rule.end
    : clockTime >= rule.start || clockTime < rule.end);
}
function stateFor(kind, time) {
  const rule = db.prepare('SELECT * FROM rules WHERE kind=?').get(kind);
  const used = db.prepare('SELECT count FROM usage WHERE day=? AND kind=?').get(time.date,kind)?.count || 0;
  const ready = kind === 'music' ? musicSources.length > 0 : !!callUrl;
  return {available:ready && inAllowedWindow(rule,time) && used < rule.limit_count, ready, remaining:Math.max(0,rule.limit_count-used)};
}
// 한글·영어 영상은 언어별로 하루 studyLimit번이고, 어느 쪽이든 하나를 틀면 둘 다 studyCooldownMinutes분 쉬어요.
function studyWait() {
  const last = Number(db.prepare("SELECT value FROM state WHERE key='study-last'").get()?.value || 0);
  return Math.max(0,Math.ceil((last + studyCooldownMinutes*60000 - Date.now())/1000));
}
function studyState(time) {
  return {
    ...Object.fromEntries(Object.keys(studyVideos).map(lang => {
      const used = db.prepare('SELECT count FROM usage WHERE day=? AND kind=?').get(time.date,`study-${lang}`)?.count || 0;
      return [lang,{remaining:Math.max(0,studyLimit-used)}];
    })),
    wait:studyWait(),
  };
}
// 영상 목록을 섞어 한 바퀴씩 재생합니다. 직전에 본 영상은 새 바퀴의 맨 끝으로 보내 연달아 나오지 않게 합니다.
function nextStudyVideo(lang) {
  const list = studyVideos[lang];
  const row = db.prepare('SELECT * FROM study WHERE lang=?').get(lang);
  let queue = row ? JSON.parse(row.queue) : [];
  let pos = row?.pos || 0;
  const last = row?.last;
  const stale = queue.length !== list.length || queue.some(id => !list.includes(id));
  if (stale || pos >= queue.length) {
    queue = [...list];
    for (let i = queue.length-1; i > 0; i--) {
      const j = Math.floor(Math.random()*(i+1));
      [queue[i],queue[j]] = [queue[j],queue[i]];
    }
    if (queue.length > 1 && queue.includes(last)) queue.push(...queue.splice(queue.indexOf(last),1));
    pos = 0;
  }
  const video = queue[pos];
  db.prepare('INSERT OR REPLACE INTO study VALUES (?,?,?,?)').run(lang,JSON.stringify(queue),pos+1,video);
  return video;
}
function moodState(time) {
  return Object.fromEntries(kids.map(member => [member,db.prepare('SELECT mood FROM moods WHERE member=? AND day=?').get(member,time.date)?.mood || null]));
}
function storeFile(table, values, bytes) {
  requireInput(bytes.length > 0,'빈 파일이에요.');
  const file = join(files, values[0]);
  writeFileSync(file, bytes, {flag:'wx',mode:0o600});
  try {
    db.prepare(`INSERT INTO ${table} VALUES (${values.map(() => '?').join(',')})`).run(...values);
  } catch (failure) {
    unlinkSync(file);
    throw failure;
  }
}
function sendFile(req, res, id, mime) {
  const file = join(files,id);
  const {size} = statSync(file);
  let start = 0, end = size-1, status = 200;
  const headers = {'Content-Type':mime,'Cache-Control':'private, no-store','Accept-Ranges':'bytes'};
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (match && (match[1] || match[2])) {
      start = match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
      if (match[1] && match[2]) end = Math.min(end,Number(match[2]));
    }
    if (!match || !(match[1] || match[2]) || start > end || start >= size) {
      res.writeHead(416,{'Content-Range':`bytes */${size}`}).end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    status = 206;
  }
  res.writeHead(status,{...headers,'Content-Length':end-start+1});
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(file,{start,end});
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}
const weatherPlace = {
  latitude:Number(process.env.DASHBOARD_LATITUDE || 37.5665),
  longitude:Number(process.env.DASHBOARD_LONGITUDE || 126.978),
};
const weatherUrl = process.env.DASHBOARD_WEATHER_URL || 'https://api.open-meteo.com/v1/forecast';
const weatherCodes = [
  [[0],'맑음','☀️'],[[1],'대체로 맑음','🌤️'],[[2],'구름 조금','⛅'],[[3],'흐림','☁️'],[[45,48],'안개','🌫️'],
  [[51,53,55,56,57],'이슬비','🌦️'],[[61,63,65,66,67],'비','🌧️'],[[80,81,82],'소나기','🌦️'],
  [[71,73,75,77,85,86],'눈','🌨️'],[[95,96,99],'천둥번개','⛈️'],
];
const weatherKind = code => code <= 1 ? 'sun' : code === 2 ? 'partly' : code <= 48 ? 'cloud' : code >= 95 ? 'storm' : [71,73,75,77,85,86].includes(code) ? 'snow' : 'rain';
const weatherHours = [9,12,15,18,21];
let weatherCache = {at:0, value:undefined};
let weatherRequest;
// 서버가 켜질 때와 30분마다 미리 받아 두고, 화면에는 저장된 날씨를 바로 줍니다.
async function weather() {
  if (weatherCache.value) {
    if (Date.now()-weatherCache.at >= 30*60000) refreshWeather().catch(() => {});
    if (Date.now()-weatherCache.at <= 6*3600000) return weatherCache.value;
  }
  return refreshWeather();
}
function refreshWeather() {
  weatherRequest ??= fetchWeather().finally(() => {weatherRequest = undefined;});
  return weatherRequest;
}
async function fetchWeather() {
  const query = new URLSearchParams({
    latitude:weatherPlace.latitude, longitude:weatherPlace.longitude, timezone:'Asia/Seoul', forecast_days:'1',
    current:'temperature_2m,weather_code', daily:'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    hourly:'temperature_2m,weather_code',
  });
  try {
    const response = await fetch(`${weatherUrl}?${query}`,{signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw new Error(`weather ${response.status}`);
    const {current,daily,hourly} = await response.json();
    const code = daily.weather_code[0];
    const [,label,icon] = weatherCodes.find(([codes]) => codes.includes(code)) || [[],'날씨','🌈'];
    weatherCache = {at:Date.now(), value:{
      label, icon,
      now:Math.round(current.temperature_2m),
      max:Math.round(daily.temperature_2m_max[0]), min:Math.round(daily.temperature_2m_min[0]),
      rain:daily.precipitation_probability_max?.[0] ?? null,
      kind:weatherKind(code),
      hours:weatherHours.flatMap(hour => {
        const index = hourly?.time?.findIndex(time => Number(time.slice(11,13)) === hour) ?? -1;
        return index < 0 ? [] : [{hour, kind:weatherKind(hourly.weather_code[index]), temp:Math.round(hourly.temperature_2m[index])}];
      }),
    }};
  } catch (failure) {
    console.error('Weather update failed:',failure.message);
    // Keep showing the last forecast for a few hours when the weather service is unreachable.
    if (!weatherCache.value || Date.now()-weatherCache.at > 6*3600000) throw error(503,'날씨를 불러오지 못했어요.');
  }
  return weatherCache.value;
}
const routes = async (req,res) => {
  const {pathname,searchParams} = new URL(req.url,'http://dashboard.local');
  const {method} = req;
  const time = seoulNow();
  if (method === 'GET' && assets.has(pathname)) {
    const {type,bytes,immutable} = assets.get(pathname);
    res.writeHead(200,{'Content-Type':type,'Cache-Control':immutable ? 'public, max-age=31536000, immutable' : 'no-cache'});
    return res.end(bytes);
  }
  // All state-changing browser requests must come from the dashboard origin.
  const {origin,host} = req.headers;
  if (method !== 'GET' && method !== 'HEAD' && origin &&
      origin !== `http://${host}` && origin !== `https://${host}`) {
    throw error(403,'같은 주소에서 다시 시도해 주세요.');
  }
  if (method === 'GET' && pathname === '/api/home') {
    const members = family.map(member => ({
      ...member,
      status:db.prepare('SELECT message FROM overrides WHERE member=? AND expires>?').get(member.id,nowISOString())?.message || statusFor(member.id,time),
      unread:db.prepare('SELECT COUNT(*) AS count FROM letters WHERE recipient=? AND read IS NULL').get(member.id).count,
    }));
    return json(res,{members, music:stateFor('music',time), call:stateFor('call',time), study:studyState(time), moods:moodState(time)});
  }
  if (method === 'GET' && pathname === '/api/version') return json(res,{version});
  if (method === 'GET' && pathname === '/api/weather') return json(res,await weather());
  if (method === 'POST' && pathname === '/api/study') {
    const {lang} = await input(req);
    requireInput(Object.hasOwn(studyVideos,lang),'공부할 글자를 골라 주세요.');
    const current = seoulNow();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!studyState(current)[lang].remaining) throw error(403,'오늘은 공부를 다했어요.');
      const wait = studyWait();
      if (wait) throw Object.assign(error(429,`조금 쉬었다 볼까요? ${Math.ceil(wait/60)}분 뒤에 볼 수 있어요.`),{wait});
      db.prepare("INSERT OR REPLACE INTO state VALUES ('study-last',?)").run(String(Date.now()));
      db.prepare('INSERT INTO usage VALUES (?,?,1) ON CONFLICT(day,kind) DO UPDATE SET count=count+1').run(current.date,`study-${lang}`);
      const video = nextStudyVideo(lang);
      db.exec('COMMIT');
      const state = studyState(current);
      return json(res,{video,remaining:state[lang].remaining,wait:state.wait});
    } catch (failure) {
      db.exec('ROLLBACK');
      throw failure;
    }
  }
  // 공부 영상의 제목과 길이: 화면이 영상을 틀 때 알려주면 저장해 두고, 부모님 설정에서 보여줍니다.
  if (method === 'POST' && pathname === '/api/study/info') {
    const {video,title,duration} = await input(req);
    requireInput(Object.values(studyVideos).flat().includes(video) && typeof title === 'string' && title.length <= 200 &&
      Number.isFinite(duration) && duration > 0 && duration < 36000,'영상 정보를 확인해 주세요.');
    const info = JSON.parse(db.prepare("SELECT value FROM state WHERE key='study-info'").get()?.value || '{}');
    info[video] = {title:title.trim(), duration:Math.round(duration)};
    db.prepare("INSERT OR REPLACE INTO state VALUES ('study-info',?)").run(JSON.stringify(info));
    return json(res,{ok:true});
  }
  if (method === 'GET' && pathname === '/api/study/info') {
    parent(req);
    const info = JSON.parse(db.prepare("SELECT value FROM state WHERE key='study-info'").get()?.value || '{}');
    return json(res,Object.fromEntries(Object.entries(studyVideos).map(([lang,list]) => [lang,list.map(video => ({video,...info[video]}))])));
  }
  if (method === 'PUT' && pathname === '/api/mood') {
    const {member,mood} = await input(req);
    requireInput(kids.includes(member) && (mood === null || moods.some(([id]) => id === mood)),'기분을 다시 골라 주세요.');
    if (mood) db.prepare('INSERT OR REPLACE INTO moods VALUES (?,?,?)').run(member,mood,time.date);
    else db.prepare('DELETE FROM moods WHERE member=?').run(member);
    return json(res,{ok:true});
  }
  if (method === 'POST' && pathname === '/api/pin') {
    if (!/^\d{4,12}$/.test(pin)) throw error(503,'서버에서 부모님 PIN을 설정해 주세요.');
    const now = Date.now();
    failures = failures.filter(at => now-at < 60000);
    if (failures.length >= 8) throw error(429,'1분 후 다시 시도해 주세요.');
    const supplied = Buffer.from(String((await input(req)).pin).slice(0,32));
    const expected = Buffer.from(pin);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      failures.push(now);
      throw error(401,'PIN이 맞지 않아요.');
    }
    for (const [token, until] of sessions) if (until <= now) sessions.delete(token);
    const token = randomUUID();
    sessions.set(token,now+30*60000);
    return json(res,{token});
  }
  if (method === 'GET' && pathname === '/api/letters') {
    const recipient = searchParams.get('member');
    if (recipient === 'all') parent(req);
    else requireInput(ids.has(recipient),'받는 사람을 확인해 주세요.');
    const letters = recipient === 'all'
      ? db.prepare('SELECT * FROM letters ORDER BY created DESC').all()
      : db.prepare('SELECT * FROM letters WHERE recipient=? ORDER BY created DESC').all(recipient);
    return json(res,letters);
  }
  // 그림 그리기: 아이가 저장한 그림(PNG)을 가족사진의 '그림' 앨범에 넣습니다.
  if (method === 'POST' && pathname === '/api/drawings') {
    requireInput(req.headers['content-type']?.split(';')[0] === 'image/png','그림 형식을 확인해 주세요.');
    const bytes = await read(req,15*1024*1024);
    requireInput(bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])),'그림 형식을 확인해 주세요.');
    const id = randomUUID();
    const current = seoulNow();
    const title = `그림 ${current.date.slice(5).replace('-','/')} ${String(current.hour).padStart(2,'0')}:${String(current.minute).padStart(2,'0')}`;
    storeFile('media',[id,'그림',title,'image/png',current.date],bytes);
    return json(res,{id,title},201);
  }
  if (method === 'POST' && pathname === '/api/letters') {
    const sender = searchParams.get('from'), recipient = searchParams.get('to');
    requireInput(ids.has(sender) && ids.has(recipient) && sender !== recipient,'보내는 사람과 받는 사람을 확인해 주세요.');
    const label = req.headers['content-type']?.split(';')[0] || '';
    const body = await read(req,12*1024*1024);
    const mime = recordingType(body) || (audio.has(label) ? label : null);
    if (!mime) {
      console.error('Letter rejected:',{label,size:body.length,head:body.subarray(0,12).toString('hex')});
      throw error(400,body.length < 12 ? '녹음이 너무 짧아요. 다시 녹음해 주세요.' : '이 기기의 녹음 형식을 저장하지 못했어요.');
    }
    const id = randomUUID();
    storeFile('letters',[id,sender,recipient,mime,nowISOString(),null,0],body);
    return json(res,{id},201);
  }
  const letter = /^\/api\/letters\/([a-f\d-]{36})\/(audio|read|star)$/.exec(pathname);
  if (letter) {
    const [,, action] = letter;
    const row = db.prepare('SELECT * FROM letters WHERE id=? AND recipient=?').get(letter[1],searchParams.get('member'));
    if (!row) throw error(404,'편지를 찾지 못했어요.');
    if ((method === 'GET' || method === 'HEAD') && action === 'audio') return sendFile(req,res,row.id,row.mime);
    if (method === 'POST' && action === 'read') {
      db.prepare('UPDATE letters SET read=COALESCE(read,?) WHERE id=?').run(nowISOString(),row.id);
      return json(res,{ok:true});
    }
    if (method === 'POST' && action === 'star') {
      const {starred} = await input(req);
      requireInput(typeof starred === 'boolean','보관 여부를 확인해 주세요.');
      db.prepare('UPDATE letters SET starred=? WHERE id=?').run(starred ? 1 : 0,row.id);
      return json(res,{ok:true});
    }
  }
  if (pathname === '/api/media' && method === 'GET') {
    const all = searchParams.get('all') === '1';
    if (all) parent(req);
    return json(res,db.prepare(all ? 'SELECT * FROM media ORDER BY captured DESC' : "SELECT * FROM media WHERE album!='music' ORDER BY captured DESC").all());
  }
  if (pathname === '/api/media' && method === 'POST') {
    parent(req);
    const mime = req.headers['content-type']?.split(';')[0];
    const album = searchParams.get('album')?.trim(), title = searchParams.get('title')?.trim(), captured = searchParams.get('captured');
    requireInput(album && album.length <= 60 && title && title.length <= 100 &&
      (album === 'music' ? audio.has(mime) : albumMedia.has(mime)) &&
      /^\d{4}-\d{2}-\d{2}$/.test(captured) && Number.isFinite(Date.parse(captured)),'앨범 정보나 파일 형식을 확인해 주세요.');
    const id = randomUUID();
    storeFile('media',[id,album,title,mime,captured],await read(req,80*1024*1024));
    return json(res,{id},201);
  }
  const media = /^\/api\/media\/([a-f\d-]{36})$/.exec(pathname);
  if (media && (method === 'GET' || method === 'HEAD')) {
    const row = db.prepare('SELECT * FROM media WHERE id=?').get(media[1]);
    if (!row) throw error(404,'파일을 찾지 못했어요.');
    if (row.album === 'music') {
      const token = searchParams.get('session');
      const grant = grants.get(token);
      const rule = db.prepare("SELECT * FROM rules WHERE kind='music'").get();
      if (!grant || grant.day !== time.date || grant.until <= Date.now() ||
          !rule.limit_count || !inAllowedWindow(rule,time)) throw error(403,'음악 이용 시간이 끝났어요.');
    }
    return sendFile(req,res,row.id,row.mime);
  }
  if (method === 'DELETE') {
    const match = /^\/api\/(letters|media)\/([a-f\d-]{36})$/.exec(pathname);
    if (match) {
      parent(req);
      const [,table,id] = match;
      const result = db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
      if (result.changes) unlinkSync(join(files,id));
      return json(res,{ok:true});
    }
  }
  if (method === 'GET' && pathname === '/api/settings') {
    parent(req);
    return json(res,{rules:db.prepare('SELECT * FROM rules').all()});
  }
  if (method === 'PUT' && pathname === '/api/settings') {
    parent(req);
    const {kind,start,end,limit} = await input(req);
    const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    requireInput(['music','call'].includes(kind) && validTime.test(start) && validTime.test(end) && Number.isInteger(limit) && limit >= 0 && limit <= 100,'시간이나 횟수를 확인해 주세요.');
    db.prepare('UPDATE rules SET start=?,end=?,limit_count=? WHERE kind=?').run(start,end,limit,kind);
    return json(res,{ok:true});
  }
  if (method === 'PUT' && pathname === '/api/status') {
    parent(req);
    const {member,message,minutes} = await input(req);
    requireInput(ids.has(member) && typeof message === 'string' && message.length <= 70 && Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440,'상태 메시지와 만료 시간을 확인해 주세요.');
    if (message.trim()) db.prepare('INSERT OR REPLACE INTO overrides VALUES (?,?,?)').run(member,message.trim(),new Date(Date.now()+minutes*60000).toISOString());
    else db.prepare('DELETE FROM overrides WHERE member=?').run(member);
    return json(res,{ok:true});
  }
  if (method === 'POST' && pathname === '/api/content') {
    const {kind} = await input(req);
    requireInput(['music','call'].includes(kind),'이용할 콘텐츠를 골라 주세요.');
    const current = seoulNow();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!stateFor(kind,current).available) throw error(403,'지금은 쉬는 시간이에요.');
      db.prepare('INSERT INTO usage VALUES (?,?,1) ON CONFLICT(day,kind) DO UPDATE SET count=count+1').run(current.date,kind);
      db.exec('COMMIT');
    } catch (failure) {
      db.exec('ROLLBACK');
      throw failure;
    }
    if (kind === 'call') return json(res,{url:callUrl});
    for (const [token, grant] of grants) if (grant.until <= Date.now()) grants.delete(token);
    const session = randomUUID();
    grants.set(session,{day:current.date,until:Date.now()+30*60000});
    return json(res,{session,tracks:db.prepare("SELECT id,title FROM media WHERE album='music' ORDER BY title").all()});
  }
  throw error(404,'페이지를 찾지 못했어요.');
};
const grants = new Map();

/* 사진 자동 가져오기: DASHBOARD_PHOTO_INBOX 폴더(예: 구글 드라이브 동기화 폴더)의 새 사진과 동영상을 앨범에 넣습니다.
   하위 폴더 이름이 앨범 이름이 되고, 폴더에서 파일을 지워도 대시보드 앨범에는 남습니다. */
const photoInbox = process.env.DASHBOARD_PHOTO_INBOX ? resolve(process.env.DASHBOARD_PHOTO_INBOX) : null;
const run = promisify(execFile);
const inboxTypes = {'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif',
  '.heic':'image/heic','.heif':'image/heic','.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm'};
// JPEG의 EXIF에서 촬영 날짜(DateTimeOriginal, 없으면 DateTime)를 읽습니다.
async function exifDate(path) {
  const handle = await openFile(path,'r');
  try {
    const {buffer} = await handle.read(Buffer.alloc(256*1024),0,256*1024,0);
    if (buffer.readUInt16BE(0) !== 0xffd8) return null;
    for (let at = 2; at + 4 < buffer.length;) {
      const marker = buffer.readUInt16BE(at), size = buffer.readUInt16BE(at+2);
      if (marker === 0xffe1 && buffer.toString('latin1',at+4,at+10) === 'Exif\0\0') {
        const tiff = at+10, little = buffer.toString('latin1',tiff,tiff+2) === 'II';
        const u16 = offset => little ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
        const u32 = offset => little ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
        const found = {};
        const scan = (ifd, depth) => {
          if (depth > 2 || tiff+ifd+2 > buffer.length) return;
          const count = u16(tiff+ifd);
          for (let i = 0; i < count; i++) {
            const entry = tiff+ifd+2+i*12;
            if (entry + 12 > buffer.length) return;
            const tag = u16(entry);
            if (tag === 0x8769) scan(u32(entry+8),depth+1);
            if (tag === 0x9003 || tag === 0x0132) found[tag] = buffer.toString('latin1',tiff+u32(entry+8),tiff+u32(entry+8)+19);
          }
        };
        scan(u32(tiff+4),0);
        const text = found[0x9003] || found[0x0132];
        const match = /^(\d{4}):(\d{2}):(\d{2})/.exec(text || '');
        return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
      }
      if ((marker & 0xff00) !== 0xff00) return null;
      at += 2 + size;
    }
    return null;
  } finally {await handle.close();}
}
let importing = false;
async function importPhotos() {
  if (!photoInbox || importing) return;
  importing = true;
  try {
    const entries = await readdir(photoInbox,{recursive:true,withFileTypes:true});
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const extension = entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase();
      let mime = inboxTypes[extension];
      if (!mime) continue;
      const path = join(entry.parentPath ?? entry.path,entry.name);
      const info = await stat(path);
      // 동기화 중인 파일은 1분 동안 바뀌지 않을 때까지 기다립니다.
      if (Date.now() - info.mtimeMs < 60000 || info.size === 0 || info.size > 200*1024*1024) continue;
      const relative = path.slice(photoInbox.length+1).split('\\').join('/');
      const source = `${relative}|${info.size}|${Math.round(info.mtimeMs)}`;
      if (db.prepare('SELECT 1 FROM imports WHERE source=?').get(source)) continue;
      const folder = relative.includes('/') ? relative.slice(0,relative.indexOf('/')) : '';
      const album = (folder && folder.toLowerCase() !== 'music' ? folder : '가족').slice(0,60);
      const title = entry.name.slice(0,entry.name.lastIndexOf('.')).slice(0,100) || '사진';
      const captured = (mime === 'image/jpeg' && await exifDate(path).catch(() => null)) ||
        seoulNow(new Date(info.mtimeMs)).date;
      const id = randomUUID();
      const target = join(files,id);
      try {
        if (mime.startsWith('image/') && mime !== 'image/gif' && process.platform === 'darwin') {
          // 맥의 sips로 긴 변을 2048px로 줄이고 JPEG로 바꿉니다(아이폰 HEIC 포함).
          await run('sips',['-s','format','jpeg','-s','formatOptions','85','-Z','2048',path,'--out',target]);
          mime = 'image/jpeg';
        } else if (mime === 'image/heic') {
          continue;
        } else {
          await copyFile(path,target);
        }
        db.prepare('INSERT INTO media VALUES (?,?,?,?,?)').run(id,album,title,mime,captured);
        db.prepare('INSERT INTO imports VALUES (?,?,?)').run(source,id,nowISOString());
      } catch (failure) {
        try {unlinkSync(target);} catch {}
        console.error('Photo import failed:',relative,failure.message);
      }
    }
  } catch (failure) {
    console.error('Photo inbox unavailable:',failure.message);
  } finally {importing = false;}
}
// 읽은 지 letterKeepDays일이 지난 편지는 하루에 한 번 지웁니다. 안 읽은 편지와 보관(⭐)한 편지는 남깁니다.
function cleanLetters() {
  const before = new Date(Date.now() - letterKeepDays*86400000).toISOString();
  for (const {id} of db.prepare('SELECT id FROM letters WHERE read IS NOT NULL AND read < ? AND COALESCE(starred,0)=0').all(before)) {
    db.prepare('DELETE FROM letters WHERE id=?').run(id);
    try {unlinkSync(join(files,id));} catch {}
  }
}
cleanLetters();
setInterval(cleanLetters,6*3600000);
refreshWeather().catch(() => {});
setInterval(() => refreshWeather().catch(() => {}),30*60000);

if (photoInbox) {
  importPhotos();
  setInterval(importPhotos,5*60000);
}

createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  // 유튜브 플레이어는 출처(도메인) 정보가 있어야 재생되므로 다른 사이트에는 도메인만 보냅니다.
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; img-src 'self' data: https://i.ytimg.com; media-src 'self' blob:; frame-src https://www.youtube-nocookie.com https://www.youtube.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {await routes(req,res);}
  catch (failure) {
    if (res.headersSent) return res.destroy();
    const status = failure.status || (failure instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error(failure);
    json(res,{error:status === 500 ? '서버에서 문제가 발생했어요.' : failure.message, ...(failure.wait ? {wait:failure.wait} : {})},status);
  }
}).listen(Number(process.env.PORT || 3000),process.env.HOST || '127.0.0.1',() => console.log(`Family dashboard listening (version ${version}).`));
