import { family, english, korean, kids, moods, musicMinutes, musicSources, quietTimes, seoulNow, statusFor, activityFor, nextFor } from './family.js';
import { State, kidPlayer, playlistIds, shuffle } from './player.js';
import { minimeSprite } from './minime.js';
import { roomScene } from './rooms.js';

const $ = id => document.getElementById(id);
const weekdays = ['일','월','화','수','목','금','토'];
const names = Object.fromEntries(family.map(member => [member.id, member.name]));
const activityLabels = {music:'신나는 동요',call:'영상 통화'};
const barColors = {jinjin:'#ff8fa3', jinhwi:'#69c08a', mom:'#a58fe0', dad:'#4a8fd6'};
const pickColors = {jinjin:'#ffe9e3', jinhwi:'#e6f4de', mom:'#efe7fa', dad:'#e2eef8'};
const activityIcons = {sleep:'🌙', play:'🧸', eat:'🍚', daycareRide:'🚌', commute:'🚍', daycare:'🏫', work:'💻', home:'🏠'};
const studyLangs = {ko:korean, en:english};
let data;
let view = 'home';
let token;
let cleanup = () => {};
let toastTimer;

// 받침이 있으면 '진솔이는', 없으면 '진휘는'
const topic = name => (name.charCodeAt(name.length-1) - 0xac00) % 28 ? `${name}이는` : `${name}는`;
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
    const failure = new Error((await response.json()).error);
    failure.status = response.status;
    throw failure;
  }
  return response.json();
}
function localMembers() {
  const time = seoulNow();
  return family.map(member => ({...member,status:statusFor(member.id,time),unread:0}));
}

/* 시계, 달력, 이번 주, 오늘의 글자 */
function renderClock() {
  const {date,hour,minute,weekday,dayIndex} = seoulNow();
  const [,month,day] = date.split('-').map(Number);
  $('date').textContent = `${month}월 ${day}일 ${weekdays[weekday]}요일`;
  $('ampm').textContent = hour < 12 ? '오전' : '오후';
  $('clock').textContent = `${hour % 12 || 12}:${String(minute).padStart(2,'0')}`;
  if ($('week').dataset.date === date) return;
  $('week').dataset.date = date;
  renderCalendar(date);
  $('week').replaceChildren(...[1,2,3,4,5,6,0].map(index => {
    const node = element('span', weekdays[index], index === 6 ? 'sat' : index === 0 ? 'sun' : '');
    if (index === weekday) node.setAttribute('aria-current','date');
    return node;
  }));
  for (const [lang,list] of Object.entries(studyLangs)) {
    const [letter,word,emoji] = list[dayIndex % list.length];
    const voice = lang === 'ko' ? 'ko-KR' : 'en-US';
    const sayLetter = button(letter,() => speak(lang === 'ko' ? letterNames[letter] || letter : letter,voice,sayLetter),'say-letter');
    sayLetter.setAttribute('aria-label',`${letter} 소리 듣기`);
    const sayWord = button('',() => speak(word,voice,sayWord),'say-word');
    sayWord.append(element('span',emoji,'pic'),element('span',word,'word'));
    sayWord.setAttribute('aria-label',`${word} 소리 듣기`);
    $(`glyph-${lang}`).replaceChildren(sayLetter,sayWord);
  }
  renderStudy();
}
function renderCalendar(date) {
  const [year,month,day] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year,month-1,1)).getUTCDay();
  const days = new Date(Date.UTC(year,month,0)).getUTCDate();
  const previousDays = new Date(Date.UTC(year,month-1,0)).getUTCDate();
  const weeks = Math.ceil((start + days) / 7);
  const weekend = index => index === 0 ? ' sun' : index === 6 ? ' sat' : '';
  const cells = weekdays.map((name,index) => element('span',name,'head' + weekend(index)));
  for (let index = 0; index < weeks * 7; index++) {
    const number = index - start + 1;
    const outside = number < 1 || number > days;
    const node = element('span',String(number < 1 ? previousDays + number : outside ? number - days : number),weekend(index % 7).trim() + (outside ? ' out' : ''));
    if (number === day) node.setAttribute('aria-current','date');
    cells.push(node);
  }
  $('month-title').textContent = `가족 활동 달력 · ${month}월`;
  $('calendar').style.setProperty('--weeks',weeks);
  $('calendar').replaceChildren(...cells);
}
function renderStudy() {
  for (const lang of Object.keys(studyLangs)) {
    const remaining = data?.study?.[lang]?.remaining;
    const title = $(`study-${lang}`);
    const badge = title.querySelector('.left');
    badge.hidden = remaining === undefined;
    badge.textContent = remaining ? `영상 ${remaining}번` : '✔ 오늘 끝!';
    title.dataset.done = String(remaining === 0);
    title.setAttribute('aria-label',`오늘의 ${lang === 'ko' ? '한글' : '영어'} 영상 보기${remaining === undefined ? '' : remaining ? `, ${remaining}번 남음` : ', 오늘은 다 봤어요'}`);
  }
}
// 글자와 그림을 누르면 아이패드의 음성으로 읽어 줍니다.
const letterNames = {ㄱ:'기역', ㄴ:'니은', ㄷ:'디귿', ㄹ:'리을', ㅁ:'미음', ㅂ:'비읍', ㅅ:'시옷', ㅇ:'이응', ㅈ:'지읒', ㅊ:'치읓', ㅋ:'키읔', ㅌ:'티읕', ㅍ:'피읖', ㅎ:'히읗'};
function speak(text, lang, source) {
  if (!('speechSynthesis' in window)) {toast('이 기기에서는 소리 읽기를 쓸 수 없어요.'); return;}
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  utterance.rate = .8;
  const voice = speechSynthesis.getVoices().find(item => item.lang.replace('_','-').startsWith(lang));
  if (voice) utterance.voice = voice;
  source?.classList.add('speaking');
  utterance.onend = utterance.onerror = () => source?.classList.remove('speaking');
  speechSynthesis.speak(utterance);
}

/* 가족 카드, 기분, 놀이 */
function renderHome() {
  const members = data?.members || localMembers();
  const time = seoulNow();
  for (const kind of ['call','music']) {
    const available = data?.[kind]?.available;
    $(kind).setAttribute('aria-disabled',String(!available));
    $(kind).querySelector('small').textContent = available ? `이용 가능 · ${data[kind].remaining}회` : '🔒 지금은 쉬는 시간';
  }
  for (const member of members) {
    let person = $(`person-${member.id}`);
    if (!person) {
      person = button('', () => showRoom(member.id), 'person');
      person.id = `person-${member.id}`;
      person.style.setProperty('--bar',barColors[member.id]);
      const inner = element('span',undefined,'card-inner');
      inner.append(element('span',`${topic(member.name)} 지금`,'person-title'),element('span',undefined,'room-box'),element('b'),element('small'),element('span','✉️','envelope'));
      person.append(inner);
      $('people').append(person);
    }
    const kind = activityFor(member.id,member.status,time);
    if (person.dataset.kind !== kind) {
      person.dataset.kind = kind;
      person.querySelector('.room-box').replaceChildren(roomScene(kind,member.id));
    }
    person.querySelector('b').textContent = `${activityIcons[kind]} ${member.status}`;
    const next = nextFor(member.id,time);
    person.querySelector('small').textContent = next ? `다음: ${next}` : '';
    const envelope = person.querySelector('.envelope');
    envelope.hidden = !member.unread;
    envelope.dataset.count = member.unread;
    person.setAttribute('aria-label',`${topic(member.name)} 지금 ${member.status}${member.unread ? `, 새 편지 ${member.unread}통` : ''}`);
  }
  $('new-letters').textContent = members.reduce((sum,member) => sum + (member.unread || 0),0);
  for (const id of kids) {
    let mood = $(`mood-${id}`);
    if (!mood) {
      mood = button('', () => openMood(id), 'card mood');
      mood.id = `mood-${id}`;
      const face = element('span',undefined,'face');
      face.append(minimeSprite(id));
      const inner = element('span',undefined,'card-inner');
      inner.append(element('span',`${names[id]} 기분`,'mood-title'),face,element('span',undefined,'mood-now'));
      mood.append(inner);
      $('moods').append(mood);
    }
    const current = moods.find(([key]) => key === data?.moods?.[id]);
    const now = mood.querySelector('.mood-now');
    now.replaceChildren(element('span',current ? current[1] : '❔'),element('b',current ? current[2] : '골라요!'));
    mood.style.setProperty('--mc',current ? current[3] : '#f3f5f8');
    mood.setAttribute('aria-label',`${names[id]} 기분: ${current ? current[2] : '아직 안 골랐어요'}. 눌러서 고르기`);
  }
  renderStudy();
  if (view.startsWith('room:')) {
    const member = members.find(item => view === `room:${item.id}`);
    if ($('room-status')) $('room-status').textContent = member.status;
  }
}

/* 날씨 그림 */
const sunArt = '<g><g stroke="#ffc94d" stroke-width="7" stroke-linecap="round"><path d="M64 6v10M64 84v10M20 50h10M98 50h10M33 19l7 7M88 74l7 7M33 81l7-7M95 19l-7 7"/></g><circle cx="64" cy="50" r="30" fill="#ffd96a"/><circle cx="54" cy="46" r="3" fill="#4a3a2a"/><path d="M70 45q4-4 8 0M56 56q8 7 16 0" stroke="#4a3a2a" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="48" cy="56" r="4" fill="#ffa3a3"/><circle cx="80" cy="56" r="4" fill="#ffa3a3"/></g>';
const cloudArt = (x, y, fill = '#fff') => `<path transform="translate(${x} ${y})" d="M0 44h58a16 16 0 0 0 0-32a22 22 0 0 0-42-6a18 18 0 0 0-16 38z" fill="${fill}" stroke="#d6e6ee" stroke-width="3"/>`;
const cloudFace = (x, y) => `<g transform="translate(${x} ${y})"><circle cx="22" cy="26" r="2.6" fill="#4a3a2a"/><circle cx="40" cy="26" r="2.6" fill="#4a3a2a"/><path d="M26 32q5 4 10 0" stroke="#4a3a2a" stroke-width="2.4" fill="none" stroke-linecap="round"/></g>`;
const weatherArt = {
  sun: sunArt,
  partly: sunArt + cloudArt(70, 60),
  cloud: cloudArt(14, 22, '#f4f8fb') + cloudArt(52, 44) + cloudFace(52, 44),
  rain: cloudArt(30, 14) + cloudFace(30, 14) + '<g stroke="#5aa9e6" stroke-width="5" stroke-linecap="round"><path d="M44 74l-4 10M64 74l-4 10M84 74l-4 10M54 92l-4 10M74 92l-4 10"/></g>',
  snow: cloudArt(30, 14) + cloudFace(30, 14) + '<g fill="#9fd3f0"><circle cx="44" cy="80" r="5"/><circle cx="66" cy="86" r="5"/><circle cx="88" cy="80" r="5"/><circle cx="54" cy="100" r="5"/><circle cx="78" cy="102" r="5"/></g>',
  storm: cloudArt(30, 14, '#e6ebf2') + cloudFace(30, 14) + '<path d="M66 64l-14 24h12l-8 22 22-30H66l8-16z" fill="#ffc94d" stroke="#e0a21d" stroke-width="2"/>',
};
const weatherIcons = {sun:'☀️', partly:'🌤️', cloud:'☁️', rain:'🌧️', snow:'🌨️', storm:'⛈️'};
const slotLabel = hour => hour < 12 ? `오전 ${hour}시` : hour === 12 ? '낮 12시' : hour < 21 ? `오후 ${hour-12}시` : `밤 ${hour-12}시`;
function markHours() {
  const slots = [...document.querySelectorAll('.hourly li')];
  const {hour} = seoulNow();
  slots.forEach((slot,index) => {
    const start = Number(slot.dataset.hour);
    const end = Number(slots[index+1]?.dataset.hour ?? 24);
    slot.classList.toggle('past',end <= hour);
    slot.classList.toggle('now',start <= hour && hour < end);
  });
}
let weatherAt = 0;
async function refreshWeather() {
  if (Date.now() - weatherAt < 10 * 60000) return;
  weatherAt = Date.now();
  const box = $('weather');
  try {
    const today = await api('weather');
    const art = element('span');
    art.innerHTML = `<svg viewBox="0 0 150 120" aria-hidden="true">${weatherArt[today.kind] || sunArt}</svg>`;
    box.replaceChildren(art.firstChild,element('b',`${today.label} ${today.max}° / 최저 ${today.min}°`),element('small',`지금 ${today.now}°`));
    if (today.rain >= 30) box.append(element('span',`☔ 비 올 확률 ${today.rain}%`,'rain'));
    box.hidden = false;
    $('hourly')?.remove();
    if (today.hours?.length) {
      const list = element('ul',undefined,'hourly');
      list.id = 'hourly';
      list.setAttribute('aria-label','시간대별 날씨');
      for (const slot of today.hours) {
        const item = element('li');
        item.dataset.hour = slot.hour;
        const row = element('span',undefined,'r');
        row.append(element('span',weatherIcons[slot.kind] || '🌈','i'),element('span',`${slot.temp}°`,'c'));
        item.append(element('span',slotLabel(slot.hour),'t'),row);
        list.append(item);
      }
      document.querySelector('.clock-card').append(list);
      markHours();
    }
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

/* 미니미로 고르는 가족 선택 */
function whoPicker(onChange) {
  const node = element('div',undefined,'who');
  let selected;
  const buttons = family.map(member => {
    const pick = button('', () => {picker.set(member.id); onChange?.(member.id);}, 'pick');
    pick.style.setProperty('--pc',pickColors[member.id]);
    pick.append(minimeSprite(member.id),element('span',member.name));
    pick.dataset.id = member.id;
    pick.setAttribute('aria-pressed','false');
    node.append(pick);
    return pick;
  });
  const picker = {
    node,
    get value() {return selected;},
    set(id) {
      selected = id;
      for (const pick of buttons) pick.setAttribute('aria-pressed',String(pick.dataset.id === id));
    },
    disable(id) {
      for (const pick of buttons) pick.disabled = pick.dataset.id === id;
      if (selected === id) picker.set(undefined);
    },
  };
  return picker;
}
function step(icon, text, content) {
  const node = element('div',undefined,'step');
  const head = element('div',undefined,'step-label');
  head.append(element('span',icon),element('b',text));
  node.append(head,content);
  return node;
}

/* 음성편지 녹음 */
function voiceRecorder(pair, onSent) {
  const node = element('div');
  const message = element('p','얼굴을 고르고 녹음해요.','record-message');
  const player = element('audio');
  player.controls = true;
  player.hidden = true;
  let stream, recorder, recording, url, timer;
  let active = true;
  const stop = button('■ 녹음 끝', () => {if (recorder?.state === 'recording') recorder.stop();}, 'big-button calm');
  stop.hidden = true;
  const send = button('💌 보내기', async () => {
    const route = pair();
    if (!recording || !route) return;
    send.disabled = true;
    try {
      await api(`letters?from=${route.from}&to=${route.to}`,{method:'POST',body:recording});
      recording = undefined;
      player.hidden = true;
      send.hidden = true;
      message.textContent = `${names[route.to]}에게 편지를 보냈어요!`;
      toast('음성편지를 보냈어요.');
      onSent?.();
      refresh();
    } catch (error) {message.textContent = error.message;}
    finally {send.disabled = false;}
  },'big-button send');
  send.hidden = true;
  const start = button('🎙️ 녹음 시작', async () => {
    if (!pair()) {message.textContent = '먼저 보내는 사람과 받는 사람 얼굴을 눌러요!'; return;}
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
        start.hidden = false;
        stop.hidden = true;
        send.hidden = !recording.size;
      };
      recorder.start();
      timer = setTimeout(() => stop.click(),90000);
      start.hidden = true;
      stop.hidden = false;
      send.hidden = true;
      message.textContent = '녹음하고 있어요…';
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      start.disabled = false;
      message.textContent = '마이크를 열지 못했어요. 브라우저 권한을 확인해 주세요.';
    }
  },'big-button');
  const actions = element('div',undefined,'actions');
  actions.append(start,stop,send,player);
  node.append(actions,message);
  const stopAll = () => {
    active = false;
    clearTimeout(timer);
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    if (url) URL.revokeObjectURL(url);
  };
  return {node, stop:stopAll};
}

/* 공통 우체통 */
let stopPost = () => {};
function openPost() {
  const to = whoPicker();
  const from = whoPicker(id => to.disable(id));
  const recorder = voiceRecorder(() => from.value && to.value ? {from:from.value,to:to.value} : null);
  stopPost = recorder.stop;
  const arrow = element('p','▼','record-message');
  $('post-body').replaceChildren(step('🙋','보내는 사람',from.node),arrow,step('📮','받는 사람',to.node),recorder.node);
  $('post-dialog').showModal();
}

/* 아이 기분 고르기 */
function openMood(id) {
  $('mood-title').textContent = `${topic(names[id])} 지금 어떤 기분이에요?`;
  $('mood-who').replaceChildren(minimeSprite(id));
  $('mood-pick').replaceChildren(...moods.map(([key,emoji,text,color]) => {
    const option = button('', async () => {
      try {
        await api('mood',{method:'PUT',body:{member:id,mood:key}});
        $('mood-dialog').close();
        refresh();
      } catch (error) {toast(error.message);}
    },'mopt');
    option.style.setProperty('--mc',color);
    option.setAttribute('aria-pressed',String(data?.moods?.[id] === key));
    option.append(element('span',emoji),element('b',text));
    return option;
  }));
  $('mood-dialog').showModal();
}

/* 오늘의 글자 영상 */
let doneTimer;
function showDone() {
  $('done').hidden = false;
  clearTimeout(doneTimer);
  doneTimer = setTimeout(() => {$('done').hidden = true;},5000);
}
let studyFinished = false;
let videoPlayer;
async function openStudy(lang) {
  if (data?.study?.[lang]?.remaining === 0) {showDone(); return;}
  try {
    const {video,remaining} = await api('study',{method:'POST',body:{lang}});
    studyFinished = remaining === 0;
    if (data?.study) data.study[lang].remaining = remaining;
    renderStudy();
    $('video-toggle').textContent = '⏸ 멈춤';
    $('video-dialog').showModal();
    videoPlayer = await kidPlayer($('video-stage'),{
      videoId:video,
      onState:state => {
        if (state === State.ENDED) $('video-dialog').close();
        else if (state === State.PLAYING) $('video-toggle').textContent = '⏸ 멈춤';
        else if (state === State.PAUSED) $('video-toggle').textContent = '▶ 다시 보기';
      },
    });
    if (!$('video-dialog').open) closeVideo();
  } catch (error) {
    if (error.status === 403) {showDone(); refresh();}
    else {studyFinished = false; toast(error.message); $('video-dialog').close();}
  }
}
function closeVideo() {
  videoPlayer?.cleanup();
  videoPlayer = undefined;
}

/* 신나는 동요: 캐릭터를 고르면 노래를 섞어서 틀고, 화면에는 썸네일과 우리 버튼만 보여요 */
let music;
function openMusic() {
  if (!data?.music?.available) {
    toast(data?.music?.ready ? '지금은 쉬는 시간이에요.' : '아직 들을 음악이 없어요.');
    return;
  }
  const pick = element('div',undefined,'music-pick');
  for (const source of musicSources) {
    const choice = button('',() => startMusic(source),'music-card');
    choice.style.setProperty('--mc',source.color);
    const face = element('img');
    Object.assign(face,{src:source.image,alt:'',width:256,height:256});
    choice.append(face,element('b',source.name));
    pick.append(choice);
  }
  $('music-title').textContent = '🎵 누구 노래를 들을까요?';
  $('music-body').replaceChildren(pick);
  $('music-dialog').showModal();
}
async function startMusic(source) {
  try {await api('content',{method:'POST',body:{kind:'music'}});}
  catch (error) {toast(error.message); $('music-dialog').close(); refresh(); return;}
  refresh();
  const stage = element('div',undefined,'yt-stage');
  const cover = element('div',undefined,'music-cover');
  cover.style.setProperty('--mc',source.color);
  const disc = element('img',undefined,'disc');
  Object.assign(disc,{src:source.image,alt:'',width:256,height:256});
  cover.append(disc);
  const holder = element('div',undefined,'music-stage');
  holder.append(stage,cover);
  const title = element('b','노래를 고르는 중…','now-title');
  const time = element('span',`🎵 ${musicMinutes}분 동안 들을 수 있어요`,'music-time');
  const toggle = button('⏸',() => {
    if (!music?.player) return;
    if (music.player.getPlayerState() === State.PLAYING) music.player.pauseVideo();
    else music.player.playVideo();
  },'big-button');
  toggle.setAttribute('aria-label','재생 또는 멈춤');
  const previous = button('⏮',() => music?.player?.previousVideo(),'big-button calm');
  previous.setAttribute('aria-label','이전 노래');
  const next = button('⏭',() => {
    if (music?.lastSong) finishMusic();
    else music?.player?.nextVideo();
  },'big-button calm');
  next.setAttribute('aria-label','다음 노래');
  const controls = element('div',undefined,'music-controls');
  controls.append(previous,toggle,next);
  const info = element('div',undefined,'music-info');
  info.append(title,controls,time);
  const view = element('div',undefined,'music-now');
  view.append(holder,info);
  $('music-title').textContent = `🎵 ${source.name} 노래`;
  $('music-body').replaceChildren(view);
  const session = music = {source, startedAt:0, lastSong:false, video:null, timer:null};
  const showTrack = () => {
    const track = session.player?.getVideoData?.();
    if (!track?.video_id) return;
    if (session.lastSong && session.video && track.video_id !== session.video) {finishMusic(); return;}
    session.video = track.video_id;
    title.textContent = track.title || `${source.name} 노래`;
    cover.style.backgroundImage = `url("https://i.ytimg.com/vi/${encodeURIComponent(track.video_id)}/hqdefault.jpg")`;
    cover.classList.add('has-thumb');
  };
  const tick = () => {
    if (music !== session || !session.startedAt) return;
    const left = musicMinutes*60000 - (Date.now() - session.startedAt);
    if (left <= 0 && !session.lastSong) {
      session.lastSong = true;
      time.textContent = '🎵 이 노래까지 듣고 끝나요';
    } else if (!session.lastSong) time.textContent = `🎵 ${Math.ceil(left/60000)}분 남았어요`;
  };
  try {
    session.player = await kidPlayer(stage,{onState:state => {
      if (music !== session) return;
      cover.classList.toggle('hidden',stage.querySelector('.yt-shield')?.classList.contains('waiting') ?? false);
      if (state === State.PLAYING) {
        toggle.textContent = '⏸';
        if (!session.startedAt) {session.startedAt = Date.now(); session.timer = setInterval(tick,5000); tick();}
        showTrack();
      } else if (state === State.PAUSED) toggle.textContent = '▶';
      else if (state === State.UNSTARTED) showTrack();
      else if (state === State.ENDED) {
        if (session.lastSong) finishMusic();
      }
    }});
    if (music !== session) {session.player.cleanup(); return;}
    let ids = [...source.videos];
    for (const list of source.lists) ids.push(...await playlistIds(session.player,list));
    if (music !== session) return;
    ids = shuffle([...new Set(ids)]).slice(0,200);
    if (!ids.length) throw new Error('노래 목록을 불러오지 못했어요.');
    cover.classList.add('hidden');
    session.player.loadPlaylist(ids,0);
  } catch (error) {
    if (music === session) {title.textContent = error.message;}
  }
}
function finishMusic() {
  const session = music;
  if (!session) return;
  session.player?.stopVideo?.();
  stopMusic();
  const end = element('div',undefined,'music-end');
  end.append(element('span','🎶'),element('b','오늘 음악 시간 끝!'),element('p','내일 또 신나게 들어요.','kid-sub'),button('닫기',() => $('music-dialog').close(),'big-button'));
  $('music-title').textContent = `🎵 ${session.source.name} 노래`;
  $('music-body').replaceChildren(end);
}
function stopMusic() {
  if (!music) return;
  clearInterval(music.timer);
  music.player?.cleanup();
  music = undefined;
}

/* 쉬는 시간: 화면 전체를 덮고, 부모님 PIN으로만 닫을 수 있어요 */
const minutesOf = text => Number(text.slice(0,2))*60 + Number(text.slice(3,5));
let quietKey;
function readDismissed() {try {return localStorage.getItem('quiet-dismissed');} catch {return null;}}
function checkQuiet() {
  const time = seoulNow();
  const now = time.hour*60 + time.minute;
  const active = quietTimes.find(item => minutesOf(item.start) <= now && now < minutesOf(item.end));
  const key = active ? `${time.date} ${active.start}` : null;
  const dialog = $('quiet-dialog');
  if (!active || readDismissed() === key) {
    if (dialog.open && quietKey) dialog.close();
    quietKey = undefined;
    return;
  }
  if (dialog.open) return;
  quietKey = key;
  for (const open of document.querySelectorAll('dialog[open]')) open.close();
  $('quiet-icon').textContent = active.icon;
  $('quiet-title').textContent = active.title;
  $('quiet-message').textContent = active.message;
  $('quiet-pin').hidden = true;
  $('quiet-pin').reset();
  $('quiet-error').textContent = '';
  dialog.showModal();
}

/* 가족 방: 받은 편지와 답장 */
function formatCreated(value) {
  return new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'short',day:'numeric',hour:'numeric',minute:'numeric'}).format(new Date(value));
}
async function showRoom(id) {
  const member = (data?.members || localMembers()).find(item => item.id === id);
  const page = navigate(`room:${id}`);
  const banner = element('div',undefined,'detail-card room-banner');
  const title = element('div');
  const status = element('p',member.status,'bubble');
  status.id = 'room-status';
  title.append(element('h1',`${member.name}의 방`),status);
  banner.append(roomScene(activityFor(id,member.status,seoulNow()),id),title);
  const mailbox = card('📬 받은 편지');
  const list = element('div','편지를 불러오는 중…','stack');
  mailbox.append(list);
  const reply = card('🎙️ 편지 보내기');
  const to = whoPicker();
  to.disable(id);
  const recorder = voiceRecorder(() => to.value ? {from:id,to:to.value} : null);
  cleanup = recorder.stop;
  reply.append(step('📮','받는 사람',to.node),recorder.node);
  page.append(banner,mailbox,reply);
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
        to.set(letter.sender);
        reply.scrollIntoView({behavior:'smooth'});
      }));
      list.append(item);
    }
  } catch (error) {list.textContent = error.message;}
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
  if (kind === 'music') {openMusic(); return;}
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
    const about = card('대시보드 정보');
    about.append(element('p','버전 확인 중…'));
    api('version').then(({version}) => {about.querySelector('p').textContent = `화면 버전: ${version}`;}).catch(() => {});
    page.append(rules,status,uploads,manage,about);
  } catch (error) {
    if (view === 'settings') page.append(element('p',error.message));
  }
}


$('home').onclick = goHome;
$('photos').onclick = showPhotos;
for (const kind of ['call','music']) $(kind).onclick = () => showActivity(kind);
for (const lang of ['ko','en']) $(`study-${lang}`).onclick = () => openStudy(lang);
$('post').onclick = openPost;
$('parent').onclick = () => {
  if (token) {showSettings(); return;}
  $('pin-form').reset();
  $('pin-error').textContent = '';
  $('parent-dialog').showModal();
};
for (const close of document.querySelectorAll('.dialog-close:not(#quiet-close)')) close.onclick = () => close.closest('dialog').close();
$('video-close').onclick = () => $('video-dialog').close();
$('video-toggle').onclick = () => {
  if (!videoPlayer) return;
  if (videoPlayer.getPlayerState() === State.PLAYING) videoPlayer.pauseVideo();
  else videoPlayer.playVideo();
};
$('music-dialog').addEventListener('close',() => {stopMusic(); $('music-body').replaceChildren();});
$('quiet-dialog').addEventListener('cancel',event => event.preventDefault());
$('quiet-close').onclick = () => {
  $('quiet-pin').hidden = false;
  $('quiet-pin').querySelector('input').focus();
};
$('quiet-pin').onsubmit = async event => {
  event.preventDefault();
  try {
    const result = await api('pin',{method:'POST',body:{pin:new FormData(event.currentTarget).get('pin')}});
    token = result.token;
    try {localStorage.setItem('quiet-dismissed',quietKey);} catch {}
    quietKey = undefined;
    $('quiet-dialog').close();
  } catch (error) {$('quiet-error').textContent = error.message;}
};
$('post-dialog').addEventListener('close',() => {stopPost(); stopPost = () => {}; $('post-body').replaceChildren();});
$('video-dialog').addEventListener('close',() => {
  closeVideo();
  refresh();
  if (studyFinished) {studyFinished = false; showDone();}
});
$('done').onclick = () => {$('done').hidden = true;};
$('pin-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const result = await api('pin',{method:'POST',body:{pin:new FormData(event.currentTarget).get('pin')}});
    token = result.token;
    $('parent-dialog').close();
    showSettings();
  } catch (error) {$('pin-error').textContent = error.message;}
};
// 시계 카드의 실제 높이를 재서 CSS 변수로 넘깁니다(예전 사파리도 지원하도록 컨테이너 쿼리 대신 사용).
const clockCard = document.querySelector('.clock-card');
const measureClock = () => clockCard.style.setProperty('--ch',`${clockCard.clientHeight}px`);
if ('ResizeObserver' in window) new ResizeObserver(measureClock).observe(clockCard);
window.addEventListener('resize',measureClock);
measureClock();
renderClock();
renderHome();
refresh();
checkQuiet();
setInterval(() => {renderClock(); markHours(); checkQuiet(); refresh();},15000);
document.addEventListener('visibilitychange',() => {
  if (!document.hidden) {renderClock(); refresh();}
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
