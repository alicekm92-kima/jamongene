import { family, english, korean, seoulNow, statusFor } from './family.js';
import { minimeSprite } from './minime.js';

const $ = id => document.getElementById(id);
const weekdays = ['일','월','화','수','목','금','토'];
const names = Object.fromEntries(family.map(member => [member.id, member.name]));
const activityLabels = {music:'음악듣기',call:'친구랑 영상통화'};
let data;
let view = 'home';
let token;
let cleanup = () => {};
let toastTimer;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, action, className = 'secondary') {
  const node = element('button', text, className);
  node.type = 'button';
  node.onclick = action;
  return node;
}
function card(title, className = 'detail-card') {
  const node = element('section', undefined, className);
  node.append(element('h2',title));
  return node;
}
function toast(text) {
  const box = $('toast');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {box.hidden = true;},3600);
}
async function api(path, {method = 'GET', body, privateAccess = false} = {}) {
  const headers = {};
  if (privateAccess && token) headers.Authorization = 'Bearer ' + token;
  if (body instanceof Blob) headers['Content-Type'] = body.type;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const response = await fetch('/api/' + path,{method,body,headers,cache:'no-store'});
  if (!response.ok) {
    if (response.status === 401 && privateAccess) token = undefined;
    throw new Error((await response.json()).error);
  }
  return response.json();
}
function localMembers() {
  const time = seoulNow();
  return family.map(member => ({...member,status:statusFor(member.id,time),unread:0}));
}
function renderClock() {
  const {date,hour,minute,weekday,dayIndex} = seoulNow();
  const [,month,day] = date.split('-').map(Number);
  $('date').textContent = `${month}월 ${day}일 · ${weekday === 0 || weekday === 6 ? '주말' : '오늘'}`;
  $('today').textContent = `오늘은 ${weekdays[weekday]}요일!`;
  $('ampm').textContent = hour < 12 ? '오전' : '오후';
  $('clock').textContent = `${hour % 12 || 12}:${String(minute).padStart(2,'0')}`;
  if ($('week').dataset.date === date) return;
  $('week').dataset.date = date;
  renderCalendar(date);
  $('week').replaceChildren(...[1,2,3,4,5,6,0].map(index => {
    const node = element('span', weekdays[index] + (index === 6 ? ' ☀' : index === 0 ? ' 🌿' : ''), index === 6 ? 'sat' : index === 0 ? 'sun' : '');
    if (index === weekday) node.setAttribute('aria-current','date');
    return node;
  }));
  $('daily-letters').replaceChildren(...[korean,english].map(list => {
    const [letter,word,emoji] = list[dayIndex % list.length];
    const node = element('div',undefined,'letter');
    node.append(element('b',letter),element('span',`${word} ${emoji}`));
    return node;
  }));
}
function renderCalendar(date) {
  const [year,month,day] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year,month-1,1)).getUTCDay();
  const days = new Date(Date.UTC(year,month,0)).getUTCDate();
  const previousDays = new Date(Date.UTC(year,month-1,0)).getUTCDate();
  const weeks = Math.ceil((start + days) / 7);
  const weekend = index => index === 0 ? ' sun' : index === 6 ? ' sat' : '';
  const cells = weekdays.map((name,index) => element('span',name,'cal-head' + weekend(index)));
  for (let index = 0; index < weeks * 7; index++) {
    const number = index - start + 1;
    const outside = number < 1 || number > days;
    const node = element('span',String(number < 1 ? previousDays + number : outside ? number - days : number),'cal-day' + weekend(index % 7) + (outside ? ' out' : ''));
    if (number === day) node.setAttribute('aria-current','date');
    cells.push(node);
  }
  $('month-title').textContent = `📅 ${year}년 ${month}월`;
  $('calendar').style.setProperty('--weeks',weeks);
  $('calendar').replaceChildren(...cells);
}
const spots = [['26%','67%'],['46%','84%'],['58%','54%'],['80%','74%']];
function renderHome() {
  const members = data?.members || localMembers();
  for (const kind of ['call','music']) {
    const available = data?.[kind]?.available;
    $(kind).setAttribute('aria-disabled',String(!available));
    $(kind).querySelector('small').textContent = available ? `이용 가능 · ${data[kind].remaining}회` : '🔒 지금은 쉬는 시간';
  }
  for (const member of members) {
    let room = $(`room-${member.id}`);
    if (!room) {
      room = button('', () => showRoom(member.id), `room ${member.color}`);
      room.id = `room-${member.id}`;
      const contents = element('span');
      contents.append(element('strong',member.room),element('span','','bubble'),element('span','','mail'));
      const avatar = element('span',undefined,'avatar');
      avatar.append(minimeSprite(member.id));
      room.append(avatar,contents);
      $('rooms').append(room);
    }
    room.querySelector('.bubble').textContent = member.status;
    const mail = room.querySelector('.mail');
    mail.classList.toggle('new-mail',member.unread > 0);
    mail.textContent = member.unread ? `💌 새 편지 ${member.unread}통` : '📬 내 우체통';
    let minime = $(`minime-${member.id}`);
    if (!minime) {
      minime = button('', () => showRoom(member.id), 'minime');
      minime.id = `minime-${member.id}`;
      const [x,y] = spots[family.findIndex(item => item.id === member.id)] || ['50%','80%'];
      minime.style.setProperty('--x',x);
      minime.style.setProperty('--y',y);
      minime.append(element('span','','say'),minimeSprite(member.id,'body'),element('span',member.name,'tag'),element('span','💌','badge'));
      $('miniroom').append(minime);
    }
    minime.querySelector('.say').textContent = member.status;
    minime.querySelector('.badge').hidden = !member.unread;
    minime.setAttribute('aria-label',`${member.room} 가기 · ${member.status}${member.unread ? ` · 새 편지 ${member.unread}통` : ''}`);
  }
  $('mh-new').textContent = members.reduce((sum,member) => sum + (member.unread || 0),0);
  if (view.startsWith('room:')) {
    const member = members.find(item => view === `room:${item.id}`);
    if ($('room-status')) $('room-status').textContent = member.status;
  }
}
let weatherAt = 0;
async function refreshWeather() {
  if (Date.now() - weatherAt < 10 * 60000) return;
  weatherAt = Date.now();
  const box = $('weather');
  try {
    const today = await api('weather');
    box.replaceChildren(
      element('span',today.icon,'w-icon'),
      element('b',today.label,'w-label'),
      element('span',`${today.now}°`,'w-now'),
      element('span',`최고 ${today.max}° / 최저 ${today.min}°`,'w-range'),
    );
    if (today.rain >= 30) box.append(element('span',`☔ 비 올 확률 ${today.rain}%`,'w-rain'));
    box.hidden = false;
  } catch {
    weatherAt = Date.now() - 8 * 60000;
    if (!box.childElementCount) box.hidden = true;
  }
}
async function refresh() {
  refreshWeather();
  try {data = await api('home');}
  catch {data = undefined;}
  renderHome();
}
function navigate(next) {
  cleanup();
  cleanup = () => {};
  view = next;
  $('home-view').hidden = next !== 'home';
  const detail = $('detail');
  detail.hidden = next === 'home';
  detail.replaceChildren();
  if (next !== 'home') detail.append(button('← 우리 집으로',goHome,'back'));
  window.scrollTo(0,0);
  return detail;
}
function goHome() {
  navigate('home');
  refresh();
}
function select(options, name, selected) {
  const node = element('select');
  if (name) node.name = name;
  for (const [value,text] of options) {
    const option = element('option',text);
    option.value = value;
    node.append(option);
  }
  if (selected) node.value = selected;
  return node;
}
function label(text, field) {
  const node = element('label',text);
  node.append(field);
  return node;
}
function field(name, type, value, options = {}) {
  const node = element('input');
  Object.assign(node,{name,type,value,...options});
  return node;
}
function formatCreated(value) {
  return new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'short',day:'numeric',hour:'numeric',minute:'numeric'}).format(new Date(value));
}
async function showRoom(id) {
  const member = (data?.members || localMembers()).find(item => item.id === id);
  const page = navigate(`room:${id}`);
  const banner = element('div',undefined,`detail-card room-banner ${member.color}`);
  const title = element('div');
  const status = element('p',member.status,'bubble');
  status.id = 'room-status';
  title.append(element('h1',member.room),status);
  const avatar = element('span',undefined,'avatar');
  avatar.append(minimeSprite(member.id));
  banner.append(avatar,title);
  const mailbox = card('📬 내 우체통');
  const list = element('div','편지를 불러오는 중…','stack');
  mailbox.append(list);
  page.append(banner,mailbox,recordCard(id));

  async function loadLetters() {
    try {
      const letters = await api(`letters?member=${id}`);
      list.replaceChildren();
      if (!letters.length) list.append(element('p','아직 편지가 없어요.'));
      for (const letter of letters) {
        const item = element('div',undefined,'list-item');
        const heading = element('strong',`${letter.read ? '✉️' : '💌 새 편지 ·'} ${names[letter.sender]} · ${formatCreated(letter.created)}`);
        const player = element('audio');
        player.controls = true;
        player.preload = 'none';
        player.src = `/api/letters/${letter.id}/audio?member=${id}`;
        if (!letter.read) player.addEventListener('playing', async () => {
          try {
            await api(`letters/${letter.id}/read?member=${id}`,{method:'POST'});
            heading.textContent = `✉️ ${names[letter.sender]} · ${formatCreated(letter.created)}`;
            refresh();
          } catch (error) {toast(error.message);}
        },{once:true});
        item.append(heading,player,button(`${names[letter.sender]}에게 답장`,() => {
          const recipient = $('letter-to');
          recipient.value = letter.sender;
          recipient.focus();
        }));
        list.append(item);
      }
    } catch (error) {list.textContent = error.message;}
  }
  await loadLetters();
}
function recordCard(sender) {
  const section = card('🎙️ 음성편지 보내기');
  const recipient = select(family.filter(member => member.id !== sender).map(member => [member.id,member.name]));
  recipient.id = 'letter-to';
  const player = element('audio');
  player.controls = true;
  player.hidden = true;
  const message = element('p','녹음한 뒤 들어보고 보낼 수 있어요.');
  let stream, recorder, recording, url, timer;
  let active = true;
  const stop = button('■ 녹음 끝내기', () => {
    if (recorder?.state === 'recording') recorder.stop();
  });
  stop.disabled = true;
  const send = button('💌 편지 보내기', async () => {
    if (!recording) return;
    send.disabled = true;
    try {
      await api(`letters?from=${sender}&to=${recipient.value}`,{method:'POST',body:recording});
      recording = undefined;
      player.hidden = true;
      message.textContent = '편지를 보냈어요!';
      toast('음성편지를 보냈어요.');
      refresh();
    } catch (error) {message.textContent = error.message; send.disabled = false;}
  },'primary');
  send.disabled = true;
  const start = button('● 녹음 시작', async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      message.textContent = '마이크를 사용하려면 HTTPS에 접속하고 마이크를 허용해 주세요.';
      return;
    }
    start.disabled = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio:true});
      if (!active) {stream.getTracks().forEach(track => track.stop()); return;}
      recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = event => {if (event.data.size) chunks.push(event.data);};
      recorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop());
        clearTimeout(timer);
        if (!active) return;
        recording = new Blob(chunks,{type:recorder.mimeType || chunks[0]?.type || 'audio/webm'});
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(recording);
        player.src = url;
        player.hidden = false;
        message.textContent = '들어보고 보낼 수 있어요.';
        start.disabled = false;
        stop.disabled = true;
        send.disabled = !recording.size;
      };
      recorder.start();
      timer = setTimeout(() => stop.click(),90000);
      stop.disabled = false;
      send.disabled = true;
      message.textContent = '녹음하고 있어요…';
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      start.disabled = false;
      message.textContent = '마이크를 열지 못했어요. 브라우저 권한을 확인해 주세요.';
    }
  },'primary');
  cleanup = () => {
    active = false;
    clearTimeout(timer);
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    if (url) URL.revokeObjectURL(url);
  };
  const controls = element('div',undefined,'row');
  controls.append(start,stop,send);
  section.append(label('받는 사람',recipient),message,controls,player);
  return section;
}

function previousWeek(date) {
  const {date:today,weekday} = seoulNow();
  const monday = new Date(today);
  monday.setUTCDate(monday.getUTCDate() - (weekday+6)%7);
  const prior = new Date(monday);
  prior.setUTCDate(prior.getUTCDate()-7);
  return date >= prior.toISOString().slice(0,10) && date < monday.toISOString().slice(0,10);
}
async function showPhotos() {
  const page = navigate('photos');
  const section = card('📷 가족사진');
  const albums = element('div',undefined,'row');
  const gallery = element('div','앨범을 불러오는 중…','row gallery');
  const viewer = element('div');
  section.append(albums,gallery,viewer);
  page.append(section);
  try {
    const media = await api('media');
    const albumNames = [...new Set(media.map(item => item.album))];
    function paint(items) {
      viewer.replaceChildren();
      gallery.replaceChildren();
      if (!items.length) gallery.append(element('p','이 앨범에는 아직 사진이나 동영상이 없어요.'));
      for (const item of items) {
        const source = '/api/media/' + item.id;
        const image = item.mime.startsWith('image/');
        const tile = button(item.title,() => {
          const node = element(image ? 'img' : 'video',undefined,'viewer');
          if (image) node.alt = item.title;
          else {node.controls = true; node.playsInline = true;}
          node.src = source;
          viewer.replaceChildren(element('h3',item.title),node);
        });
        if (image) {
          const thumbnail = element('img');
          Object.assign(thumbnail,{src:source,alt:'',loading:'lazy'});
          tile.prepend(thumbnail);
        } else tile.prepend(element('span','🎬'));
        gallery.append(tile);
      }
    }
    albums.append(button('지난주',() => paint(media.filter(item => previousWeek(item.captured)))));
    for (const album of albumNames) albums.append(button(album,() => paint(media.filter(item => item.album === album))));
    paint(media.filter(item => previousWeek(item.captured)));
  } catch (error) {gallery.textContent = error.message;}
}

async function showActivity(kind) {
  if (!data?.[kind]?.available) {
    toast(data?.[kind]?.ready ? '지금은 쉬는 시간이에요.' : kind === 'call' ? '영상통화 친구를 연결할 준비를 하고 있어요.' : '아직 들을 음악이 없어요.');
    return;
  }
  const page = navigate(kind);
  const section = card(activityLabels[kind]);
  const message = element('p',kind === 'call' ? '🚌 타요 친구' : '🎵 부모님이 골라둔 음악을 들을 수 있어요.');
  const start = button(kind === 'call' ? '타요 친구와 통화 시작' : '음악 이용 시작',async () => {
    start.disabled = true;
    try {
      const grant = await api('content',{method:'POST',body:{kind}});
      if (!section.isConnected) return;
      start.remove();
      if (kind === 'call') {
        const link = element('a','🚌 연결된 영상통화 열기','primary');
        link.href = grant.url;
        section.append(link);
      } else {
        const player = element('audio');
        player.controls = true;
        const play = select(grant.tracks.map(item => [item.id,item.title]));
        const update = () => {player.src = `/api/media/${play.value}?session=${grant.session}`;};
        play.onchange = update;
        update();
        section.append(label('들을 음악',play),player);
      }
    } catch (error) {message.textContent = error.message; start.disabled = false;}
    finally {refresh();}
  },'primary');
  section.append(message,start);
  page.append(section);
}

function settingsForm(section, fields, submitText, submit) {
  const form = element('form',undefined,'stack');
  const save = element('button',submitText,'primary');
  form.append(...fields,save);
  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    try {await submit(new FormData(form)); toast('저장했어요.'); refresh();}
    catch (error) {toast(error.message);}
    finally {save.disabled = false;}
  };
  section.append(form);
  return form;
}
async function showSettings() {
  const page = navigate('settings');
  try {
    const [settings, files, letters] = await Promise.all([
      api('settings',{privateAccess:true}),api('media?all=1',{privateAccess:true}),api('letters?member=all',{privateAccess:true}),
    ]);
    if (view !== 'settings') return;
    const rules = card('이용 시간과 횟수');
    for (const rule of settings.rules) {
      const group = element('fieldset');
      group.append(element('legend',activityLabels[rule.kind]));
      rules.append(group);
      settingsForm(group,[
        label('시작',field('start','time',rule.start,{required:true})),
        label('종료',field('end','time',rule.end,{required:true})),
        label('하루 횟수',field('limit','number',rule.limit_count,{min:0,max:100,required:true})),
      ],'이용 규칙 저장', form => api('settings',{method:'PUT',privateAccess:true,body:{
        kind:rule.kind,start:form.get('start'),end:form.get('end'),limit:Number(form.get('limit')),
      }}));
    }
    rules.append(element('p','시작과 종료가 같으면 종일 허용합니다. 하루 횟수를 0으로 설정하면 잠깁니다.'));
    const status = card('가족 상태 메시지');
    settingsForm(status,[
      label('가족',select(family.map(member => [member.id,member.name]),'member')),
      label('메시지 (비우면 시간표로 복귀)',field('message','text','',{maxLength:70})),
      label('유지 시간 (분)',field('minutes','number',120,{min:1,max:1440,required:true})),
    ],'상태 저장',form => api('status',{method:'PUT',privateAccess:true,body:{
      member:form.get('member'),message:form.get('message'),minutes:Number(form.get('minutes')),
    }}));
    const uploads = card('사진·동영상·음악 추가');
    settingsForm(uploads,[
      label('파일',field('file','file','',{required:true,accept:'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,audio/*'})),
      label('제목',field('title','text','',{required:true,maxLength:100})),
      label('앨범 이름 (음악은 music)',field('album','text','가족',{required:true,maxLength:60})),
      label('촬영일 또는 등록일',field('captured','date',seoulNow().date,{required:true})),
    ],'파일 추가',async form => {
      const options = new URLSearchParams({album:form.get('album'),title:form.get('title'),captured:form.get('captured')});
      await api('media?' + options,{method:'POST',privateAccess:true,body:form.get('file')});
      await showSettings();
    });
    const manage = card('보관 파일 관리');
    for (const [type,entries] of [['media',files],['letters',letters]]) {
      manage.append(element('h3', type === 'media' ? '앨범·음악' : '음성편지'));
      if (!entries.length) manage.append(element('p','저장 항목이 없어요.'));
      for (const entry of entries) {
        const caption = entry.title || `${names[entry.sender]} → ${names[entry.recipient]} · ${formatCreated(entry.created)}`;
        const row = element('div',undefined,'row list-item');
        row.append(element('span',caption),button('삭제',async () => {
          if (!window.confirm('이 항목을 삭제할까요?')) return;
          try {await api(`${type}/${entry.id}`,{method:'DELETE',privateAccess:true}); await showSettings(); refresh();}
          catch (error) {toast(error.message);}
        }));
        manage.append(row);
      }
    }
    page.append(rules,status,uploads,manage);
  } catch (error) {
    if (view === 'settings') page.append(element('p',error.message));
  }
}

$('home').onclick = goHome;
$('photos').onclick = showPhotos;
for (const kind of ['call','music']) $(kind).onclick = () => showActivity(kind);
for (const tab of document.querySelectorAll('[data-open]')) tab.onclick = () => $(tab.dataset.open).click();
$('parent').onclick = () => {
  if (token) {showSettings(); return;}
  $('pin-form').reset();
  $('pin-error').textContent = '';
  $('parent-dialog').showModal();
};
document.querySelector('.dialog-close').onclick = () => $('parent-dialog').close();
$('pin-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const result = await api('pin',{method:'POST',body:{pin:new FormData(event.currentTarget).get('pin')}});
    token = result.token;
    $('parent-dialog').close();
    showSettings();
  } catch (error) {$('pin-error').textContent = error.message;}
};
renderClock();
renderHome();
refresh();
setInterval(() => {renderClock(); refresh();},15000);
document.addEventListener('visibilitychange',() => {
  if (!document.hidden) {renderClock(); refresh();}
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
