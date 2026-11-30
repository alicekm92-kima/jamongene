// 유튜브 영상을 아이용으로 재생합니다. 유튜브 기본 버튼은 끄고, 화면 위를 막으로 덮어 제목·더보기·로고를 누를 수 없게 합니다.
// 아이패드에서 자동 재생이 막히면, 처음 한 번만 가운데의 유튜브 재생 버튼을 누를 수 있게 막의 가운데를 열어 둡니다.
let apiPromise;
function loadYouTube() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {previous?.(); resolve(window.YT);};
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {apiPromise = undefined; script.remove(); reject(new Error('유튜브를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'));};
    document.head.append(script);
  });
  return apiPromise;
}

export const State = {UNSTARTED:-1, ENDED:0, PLAYING:1, PAUSED:2, BUFFERING:3, CUED:5};

// stage 안에 플레이어와 막(shield)을 만듭니다. 막은 위·가운데·아래 세 칸이고, 재생 전에는 가운데만 열려 있습니다.
export async function kidPlayer(stage, {videoId, onState, onError} = {}) {
  const YT = await loadYouTube();
  const frame = document.createElement('div');
  frame.className = 'yt-frame';
  const mount = document.createElement('div');
  frame.append(mount);
  const shield = document.createElement('div');
  shield.className = 'yt-shield waiting';
  for (const part of ['top','mid','bottom']) {
    const piece = document.createElement('div');
    piece.className = part;
    shield.append(piece);
  }
  const hint = document.createElement('p');
  hint.className = 'yt-hint';
  hint.textContent = '가운데 ▶를 눌러 시작해요';
  hint.hidden = true;
  shield.querySelector('.mid').append(hint);
  stage.replaceChildren(frame, shield);
  const hintTimer = setTimeout(() => {if (shield.classList.contains('waiting')) hint.hidden = false;}, 2500);
  const player = await new Promise((resolve, reject) => {
    const created = new YT.Player(mount, {
      host:'https://www.youtube-nocookie.com', width:'100%', height:'100%', ...(videoId ? {videoId} : {}),
      playerVars:{autoplay:1, controls:0, disablekb:1, fs:0, rel:0, playsinline:1, iv_load_policy:3, modestbranding:1, cc_load_policy:0, origin:location.origin},
      events:{
        onReady:() => resolve(created),
        onStateChange:event => {
          if (event.data === State.PLAYING) {
            shield.classList.remove('waiting');
            hint.hidden = true;
          }
          onState?.(event.data, created);
        },
        onError:event => {onError?.(event.data); reject(new Error('영상을 재생할 수 없어요.'));},
      },
    });
  });
  player.cleanup = () => {
    clearTimeout(hintTimer);
    try {player.destroy();} catch {}
    stage.replaceChildren();
  };
  return player;
}

// 재생목록의 영상 목록을 알아냅니다. 목록을 불러오는 데 시간이 걸려서 잠시 기다립니다.
export async function playlistIds(player, list) {
  player.cuePlaylist({listType:'playlist', list});
  for (let tries = 0; tries < 40; tries++) {
    await new Promise(resolve => setTimeout(resolve, 150));
    const ids = player.getPlaylist?.();
    if (ids?.length) return ids;
  }
  return [];
}

export function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
