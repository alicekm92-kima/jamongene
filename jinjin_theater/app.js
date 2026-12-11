'use strict';
const $=s=>document.querySelector(s),KEY='little-cinema-v1';
const defaults={max:30,lang:'all',auto:false,remaining:0,started:false,pinHash:'',salt:'',favorites:[],locked:false,mode:'timed',singleId:null};
let state;try{state={...defaults,...JSON.parse(localStorage.getItem(KEY)||'{}')}}catch{state={...defaults}}
let category='all',fav=false,player=null,current=null,playing=false,last=0,parentUnlocked=false;
const catInfo=c=>CATEGORIES.find(x=>x[0]===c)||CATEGORIES[0];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=s=>`${Math.floor(Math.max(0,Math.ceil(s))/60)}:${String(Math.max(0,Math.ceil(s))%60).padStart(2,'0')}`;
function save(){localStorage.setItem(KEY,JSON.stringify(state))}
function exceedsDurationLimit(v,seconds,maxSeconds){
 return (seconds>0&&seconds<=90&&v.allowShort!==true)||seconds>maxSeconds;
}
function allowedVideo(v){return Number.isFinite(v.seconds)&&v.seconds>0&&!exceedsDurationLimit(v,v.seconds,1800)&&!/(?:#?shorts\b|쇼츠|숏츠|숏폼)/i.test(v.title)}
let catalog=[];
const listOffsets=new Map();
const listKey=()=>fav?'favorites':category;
function videos(){return catalog.filter(allowedVideo)}
const CATEGORY_IMAGES={kongsuni:'wmcPLlO1muQ',tayo:'QLuun1IvvTc',titipo:'oFbV5leipmY',babybus:'nH8YZgVYsuU',pororo:'YyEIv59I-2U',numbers:'SfI9baLtPBQ',kbs:'XwKrnGFaAVI',
 supersimplesongs:'yCjJyiqpAuU',cocomelon:'n2puCPKOGFI',mothergooseclub:'iwgfEQk4p4U',
 babybus_en:'G8haTfUjD58',peppapigofficial:'WwKJI5cuIug',pinkfong:'IfwJi-HEW-o',
 hogi:'nA3XS9U9w-E',officialalphablocks:'TkXdBBznrGM',badanamu:'1IjlMQiAqWA'};
function categoryIcon(c){
 if(c[0]!=='all'&&!CATEGORY_IMAGES[c[0]])return `<span class="characterIcon" style="--character-bg:${c[3]}" aria-hidden="true">${c[2]}</span>`;
 return c[0]==='all'?'<span class="characterIcon allIcon" aria-hidden="true">▦</span>':`<span class="characterIcon" style="--character-bg:${c[3]}" aria-hidden="true"><img src="https://i.ytimg.com/vi/${CATEGORY_IMAGES[c[0]]}/hqdefault.jpg" alt=""></span>`}
function filtered(){const q=$('#search').value.trim().toLowerCase();return videos().filter(v=>(category==='all'||v.cat===category)&&v.seconds<=state.max*60&&(state.lang==='all'||v.lang===state.lang)&&(!fav||state.favorites.includes(v.id))&&(`${v.title} ${catInfo(v.cat)[1]}`).toLowerCase().includes(q))}
function orderedVideos(list=filtered()){
 const offset=list.length?(listOffsets.get(listKey())||0)%list.length:0;
 return [...list.slice(offset),...list.slice(0,offset)];
}
$('#moreVideos').onclick=()=>{
 const list=filtered();
 if(list.length<2)return;
 const step=list.length>12?12:1;
 listOffsets.set(listKey(),((listOffsets.get(listKey())||0)+step)%list.length);
 render();
};
function render(){
 $('#sideCats').innerHTML=CATEGORIES.slice(1).map(c=>`<button class="nav ${category===c[0]&&!fav?'active':''}" data-cat="${c[0]}">${categoryIcon(c)}<span>${c[1]}</span></button>`).join('');
 $('#cats').innerHTML=CATEGORIES.map(c=>`<button class="cat ${category===c[0]&&!fav?'active':''}" data-cat="${c[0]}">${categoryIcon(c)}<span>${c[1]}</span></button>`).join('');
 $('#heading').textContent=fav?'좋아하는 영상':category==='all'?'전체 영상':catInfo(category)[1]+'의 이야기';
 const list=orderedVideos();$('#moreVideos').disabled=list.length<2;$('#count').textContent=`${list.length}개의 영상 · 숏폼 제외 · 한 편 ${state.max}분 이내${state.lang==='all'?'':state.lang==='ko'?' · 한국어':' · 영어'}`;

 $('#allNav').classList.toggle('active',category==='all'&&!fav);$('#favNav').classList.toggle('active',fav);
 $('#grid').innerHTML=list.length?list.map(v=>`<article class="card"><button class="thumb" data-play="${v.id}" aria-label="${esc(v.title)} 재생"><img loading="lazy" src="https://i.ytimg.com/vi/${v.id}/hqdefault.jpg" alt="${esc(v.title)}"><span class="duration">${fmt(v.seconds)}</span></button><button class="cardTitle" data-play="${v.id}">${esc(v.title)}</button><button class="heart ${state.favorites.includes(v.id)?'on':''}" data-fav="${v.id}" aria-label="좋아하는 영상 ${state.favorites.includes(v.id)?'해제':'추가'}">${state.favorites.includes(v.id)?'♥':'♡'}</button><div class="meta">${catInfo(v.cat)[1]} · ${v.lang==='en'?'영어':'한국어'}${v.seconds<60?' · 짧은 영상':''}</div></article>`).join(''):'<div class="empty">🌱<h3>조건에 맞는 영상이 없어요</h3><p>다른 친구를 고르거나 부모 설정에서 필터를 바꿔주세요.</p></div>';
 updateTimer();}
function updateTimer(){
 let t='◷ 시청시간을 정해주세요';
 if(state.locked)t='시청이 끝났어요';
 else if(state.started&&state.mode==='single')t='영상 1개만 보고 마쳐요';
 else if(state.started&&state.remaining>0)t=`남은 시청시간 ${fmt(state.remaining)}`;
 else if(state.started&&current){const left=player?Math.max(0,player.getDuration()-player.getCurrentTime()):0;t=`마지막 영상 · 끝나면 쉬어요 ${fmt(left)}`}
 else if(state.started)t='시청이 끝났어요';
 $('#timer').textContent=t;$('#watchTimer').textContent=t;
 $('#next').disabled=state.mode==='single'||state.remaining<=0;
}
let mathAnswer=0;
function showParent(){if(current)stop();parentUnlocked=false;$('#gate').hidden=false;$('#settings').hidden=true;$('#pin').value='';$('#gateError').textContent='';const a=12+Math.floor(Math.random()*18),b=3+Math.floor(Math.random()*7);mathAnswer=a+b;$('#gateTitle').textContent='부모님, 확인해주세요';$('#gateDesc').textContent=`${a} + ${b} = ?`;if(!$('#parentDialog').open)$('#parentDialog').showModal()}
$('#gate').onsubmit=e=>{e.preventDefault();if(Number($('#pin').value)!==mathAnswer||!$('#pin').value){$('#gateError').textContent='다시 계산해주세요.';return}parentUnlocked=true;$('#gate').hidden=true;$('#settings').hidden=false;$('#maxMinutes').value=state.max;$('#language').value=state.lang;$('#auto').checked=state.auto;$('#budget').value=30;$('#pin').value=''};
function settingsSave(reset,mode='timed'){if(!parentUnlocked)return;state.max=Math.min(30,Math.max(1,Number($('#maxMinutes').value)));state.lang=$('#language').value;state.auto=$('#auto').checked;if(reset){const n=Number($('#budget').value);if(n<10||n>60||n%10!==0)return;state.remaining=n*60;state.started=true;state.locked=false;state.mode=mode;state.singleId=null;if($('#finished').open)$('#finished').close()}save();render();$('#parentDialog').close();parentUnlocked=false}
$('#settingsForm').onsubmit=e=>{e.preventDefault();settingsSave(true)};$('#saveOnly').onclick=()=>settingsSave(false);$('#singleVideo').onclick=()=>settingsSave(true,'single');
function stop(){account();const mustFinish=current&&(state.mode==='single'||state.remaining<=0);playing=false;if(player){try{player.destroy()}catch{}player=null}current=null;$('#playerWrap').innerHTML='<div id="player"></div>';if($('#watch').open)$('#watch').close();release();if(mustFinish)finish()}
function finish(){state.locked=true;stop();state.remaining=0;save();updateTimer();if(!$('#finished').open)$('#finished').showModal()}
function account(){if(!playing||state.mode==='single')return;const now=Date.now();state.remaining=Math.max(0,state.remaining-(now-last)/1000);last=now;save();updateTimer()}
const tabId=crypto.randomUUID();let leaseTimer;function claim(){let l;try{l=JSON.parse(localStorage.getItem('cinema-lease')||'null')}catch{}if(l&&l.id!==tabId&&Date.now()-l.at<3500)return false;localStorage.setItem('cinema-lease',JSON.stringify({id:tabId,at:Date.now()}));clearInterval(leaseTimer);leaseTimer=setInterval(()=>localStorage.setItem('cinema-lease',JSON.stringify({id:tabId,at:Date.now()})),1000);return true}
function release(){clearInterval(leaseTimer);try{const l=JSON.parse(localStorage.getItem('cinema-lease')||'null');if(l?.id===tabId)localStorage.removeItem('cinema-lease')}catch{}}
function play(id){if(state.locked){finish();return}if(current&&(state.remaining<=0||state.mode==='single'))return;stop();if(!state.started){showParent();return}if(state.mode!=='single'&&state.remaining<=0){finish();return}const v=filtered().find(v=>v.id===id);if(!v)return;if(!window.YT?.Player){alert('YouTube 플레이어 연결을 기다리고 있어요. 인터넷 연결을 확인한 뒤 다시 눌러주세요.');return}if(!claim()){alert('다른 탭에서 영상을 보고 있어요. 그 탭의 영상을 닫아주세요.');return}current=v;if(state.mode==='single'){state.singleId=id;save()}$('#next').disabled=state.mode==='single';$('#watchTitle').textContent=v.title;$('#watchCat').textContent=catInfo(v.cat)[1];$('#playerStatus').textContent='재생 버튼을 누르면 시청시간이 시작돼요.';$('#watch').showModal();player=new YT.Player(createCinemaFrame(id),{events:{onReady:e=>{disableCaptions(e.target);const d=e.target.getDuration();if(exceedsDurationLimit(current,d,state.max*60)){stop();alert('숏폼 제외 또는 현재 길이 제한에 해당하는 영상입니다.');return}e.target.playVideo()},onApiChange:e=>disableCaptions(e.target),onStateChange:e=>{disableCaptions(e.target);account();playing=false;if(e.data===1){if(!current)return;const actual=e.target.getVideoData().video_id,d=e.target.getDuration();if(actual!==current.id||exceedsDurationLimit(current,d,state.max*60)||state.locked){stop();return}playing=true;last=Date.now();$('#playerStatus').textContent='재생 중 · 일시정지하면 타이머도 멈춰요.'}else if(e.data===0){if(state.mode==='single'||state.remaining<=0){finish();return}const next=nextId();stop();if(state.auto&&next)play(next)}else if(e.data===2)$('#playerStatus').textContent='일시정지 · 시청시간도 잠시 쉬고 있어요.'},onError:()=>{account();playing=false;$('#playerStatus').textContent='이 영상은 여기서 재생할 수 없어요. 다른 영상을 골라주세요.'}}})}
function nextId(){const a=orderedVideos();if(!a.length)return null;const idx=a.findIndex(v=>v.id===current?.id);return a[idx+1]?.id||null}
$('#next').onclick=()=>{const id=nextId();if(id)play(id);else{stop()}};
setInterval(()=>{account();if(current)updateTimer();if(playing&&player&&current){const d=player.getDuration();if(exceedsDurationLimit(current,d,state.max*60)||player.getVideoData().video_id!==current.id)stop()}},250);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&player){account();playing=false;player.pauseVideo()}});window.addEventListener('pagehide',()=>{account();playing=false;release()});window.addEventListener('storage',e=>{if(e.key===KEY){if(player)stop();try{state={...defaults,...JSON.parse(e.newValue||'{}')};if(state.locked)finish();render()}catch{}}});
document.addEventListener('click',e=>{const c=e.target.closest('[data-cat]');if(c){category=c.dataset.cat;fav=false;render()}const v=e.target.closest('[data-play]');if(v)play(v.dataset.play);const f=e.target.closest('[data-fav]');if(f){const id=f.dataset.fav;state.favorites=state.favorites.includes(id)?state.favorites.filter(x=>x!==id):[...state.favorites,id];save();render()}const close=e.target.closest('[data-close]');if(close){$('#'+close.dataset.close).close();parentUnlocked=false}});
$('#menu').onclick=()=>document.body.classList.toggle('navCollapsed');
$('#home').onclick=$('#allNav').onclick=()=>{category='all';fav=false;$('#search').value='';render()};$('#favNav').onclick=()=>{fav=true;category='all';render()};$('#parent').onclick=showParent;$('#search').oninput=render;$('#closeWatch').onclick=stop;$('#watch').addEventListener('cancel',e=>{e.preventDefault();stop()});$('#parentDialog').addEventListener('close',()=>{parentUnlocked=false});$('#finishHome').onclick=showParent;$('#finished').addEventListener('cancel',e=>e.preventDefault());
async function loadCatalog(){
 $('#catalogStatus').textContent='영상 목록을 불러오는 중…';
 try {
  const r=await fetch('./videos.json',{cache:'no-store'});
  if(!r.ok)throw Error('HTTP '+r.status);
  const data=await r.json();
  if(data.schemaVersion!==1||!Array.isArray(data.videos))throw Error('목록 형식 오류');
  const valid=data.videos.every(v=>/^[A-Za-z0-9_-]{11}$/.test(v.id)&&typeof v.title==='string'&&Number.isFinite(v.seconds)&&CATEGORIES.some(c=>c[0]===v.cat&&c[0]!=='all')&&['ko','en'].includes(v.lang));
  if(!valid)throw Error('영상 정보 형식 오류');
  catalog=[...new Map(data.videos.map(v=>[v.id,v])).values()];listOffsets.clear();render();
  $('#catalogStatus').textContent=data.source==='starter'?'기본 예시 목록입니다. 컴퓨터에서 목록 갱신 후 videos.json을 업로드해주세요.':`목록 갱신: ${data.generatedAt?new Date(data.generatedAt).toLocaleString():'날짜 없음'}`;
 }catch(e){$('#catalogStatus').textContent='목록을 불러오지 못했어요. 인터넷 연결과 videos.json 업로드를 확인한 뒤 다시 눌러주세요.'}
}
$('#reloadCatalog').onclick=loadCatalog;
if(state.started&&(state.locked||(state.mode==='single'&&state.singleId)||state.remaining<=0)){state.locked=true;finish()}render();loadCatalog();
