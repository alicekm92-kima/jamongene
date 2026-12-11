'use strict';

// Keep video playback inside the theater. The app supplies its own controls.
function createCinemaFrame(id) {
  const frame = document.createElement('iframe');
  frame.id = 'player';
  frame.title = '작은 극장 영상';
  frame.tabIndex = -1;
  frame.setAttribute('inert', '');
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
  frame.setAttribute('allow', 'autoplay; encrypted-media');
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  const params = new URLSearchParams({enablejsapi:'1', playsinline:'1', controls:'0', fs:'0', rel:'0', disablekb:'1', cc_load_policy:'0', origin:location.origin});
  frame.src = 'https://www.youtube.com/embed/' + encodeURIComponent(id) + '?' + params;
  document.querySelector('#playerWrap').replaceChildren(frame);
  return frame;
}

// YouTube가 캡션 모듈을 늦게 다시 붙이는 경우에도 기본 자막을 끈다.
// 영상 자체에 이미 구워진 자막은 플레이어 API로 제어할 수 없으므로 그대로 둔다.
function disableCaptions(target) {
  try { target?.unloadModule?.('captions'); } catch {}
}

const cinemaToggle = document.querySelector('#cinemaToggle');
const cinemaFull = document.querySelector('#cinemaFull');
cinemaToggle.addEventListener('click', () => {
  if (!player || !current || !player.getPlayerState) return;
  if (player.getPlayerState() === 1) player.pauseVideo();
  else player.playVideo();
});
cinemaFull.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
  } catch {}
});
function updateCinemaControls() {
  cinemaToggle.disabled = !current || !player || typeof player.getPlayerState !== 'function';
  cinemaToggle.textContent = playing ? '❚❚ 일시정지' : '▶ 재생';
  cinemaFull.hidden = !document.documentElement.requestFullscreen;
}
document.querySelector('#watch').addEventListener('close', () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
});
setInterval(updateCinemaControls, 250);
