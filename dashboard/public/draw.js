// 그림 그리기: 화면 전체가 하얀 도화지이고, 사인펜 굵기의 펜·7색과 검정·지우개·새 도화지·저장이 있습니다.
// 펜(스타일러스)을 한 번 쓰면 그다음부터는 손바닥이 닿아도 그려지지 않게 손가락 터치를 무시합니다.
export const drawColors = [
  ['빨강', '#ff3b30'], ['주황', '#ff9500'], ['노랑', '#ffcc00'], ['초록', '#34c759'],
  ['파랑', '#1e88ff'], ['남색', '#3949ab'], ['보라', '#a54fd6'],
];
const black = ['검정', '#222222'];
const penWidth = 7;
const eraserWidth = 36;
const draftKey = 'drawing-draft';
const $ = id => document.getElementById(id);

export function setupDrawing({save, toast}) {
  const dialog = $('draw-dialog');
  const canvas = $('draw-canvas');
  const context = canvas.getContext('2d');
  let color = drawColors[0][1];
  let erasing = false;
  let dirty = false;
  let penSeen = false;
  const strokes = new Map();

  // 색 버튼 7개 + 검정
  const swatches = [...drawColors, black].map(([name, value]) => {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'swatch' + (value === black[1] ? ' black' : '');
    swatch.style.setProperty('--c', value);
    swatch.setAttribute('aria-label', name);
    swatch.onclick = () => {color = value; erasing = false; markTools();};
    $('swatches').append(swatch);
    return [value, swatch];
  });
  function markTools() {
    for (const [value, swatch] of swatches) swatch.setAttribute('aria-pressed', String(!erasing && value === color));
    $('draw-eraser').setAttribute('aria-pressed', String(erasing));
  }
  $('draw-eraser').onclick = () => {erasing = true; markTools();};
  markTools();

  // 도화지 크기를 화면에 맞춥니다. 화면을 돌려도 그린 그림은 그대로 남습니다.
  function fit() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
    if (!width || !height || (canvas.width === width && canvas.height === height)) return;
    const copy = document.createElement('canvas');
    copy.width = canvas.width; copy.height = canvas.height;
    if (copy.width && copy.height) copy.getContext('2d').drawImage(canvas, 0, 0);
    canvas.width = width; canvas.height = height;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    if (copy.width && copy.height) context.drawImage(copy, 0, 0);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  function blank() {
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.restore();
    dirty = false;
    try {localStorage.removeItem(draftKey);} catch {}
  }
  function point(event) {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }
  function line(from, to) {
    context.strokeStyle = erasing ? '#ffffff' : color;
    context.lineWidth = erasing ? eraserWidth : penWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(...from);
    context.lineTo(...to);
    context.stroke();
    dirty = true;
  }
  canvas.addEventListener('pointerdown', event => {
    if (event.pointerType === 'pen') penSeen = true;
    else if (event.pointerType === 'touch' && penSeen) return;
    event.preventDefault();
    canvas.setPointerCapture?.(event.pointerId);
    const start = point(event);
    strokes.set(event.pointerId, start);
    line(start, start);
  });
  canvas.addEventListener('pointermove', event => {
    let last = strokes.get(event.pointerId);
    if (!last) return;
    event.preventDefault();
    for (const sample of event.getCoalescedEvents?.() || [event]) {
      const next = point(sample);
      line(last, next);
      last = next;
    }
    strokes.set(event.pointerId, last);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, event => strokes.delete(event.pointerId));

  // 새 도화지: 그린 게 있으면 한 번 더 물어봅니다.
  $('draw-clear').onclick = () => {if (dirty) $('draw-confirm').hidden = false; else blank();};
  $('draw-clear-yes').onclick = () => {blank(); $('draw-confirm').hidden = true;};
  $('draw-clear-no').onclick = () => {$('draw-confirm').hidden = true;};

  $('draw-save').onclick = () => {
    if (!dirty) {toast('먼저 그림을 그려 보세요!'); return;}
    $('draw-save').disabled = true;
    canvas.toBlob(async blob => {
      try {
        await save(blob);
        toast('저장했어요! 가족 사진의 "그림" 앨범에서 볼 수 있어요.');
      } catch (error) {toast(error.message);}
      finally {$('draw-save').disabled = false;}
    }, 'image/png');
  };

  // 닫거나 앱을 내려도 그리던 그림은 이 기기에 남겨 두었다가 다시 열면 이어서 그립니다.
  function keepDraft() {
    if (!dirty) return;
    try {localStorage.setItem(draftKey, canvas.toDataURL('image/png'));} catch {}
  }
  $('draw-close').onclick = () => dialog.close();
  dialog.addEventListener('close', keepDraft);
  document.addEventListener('visibilitychange', () => {if (document.hidden && dialog.open) keepDraft();});
  window.addEventListener('resize', () => {if (dialog.open) fit();});

  return function openDrawing() {
    $('draw-confirm').hidden = true;
    dialog.showModal();
    fit();
    let draft = null;
    try {draft = localStorage.getItem(draftKey);} catch {}
    if (draft && !dirty) {
      const image = new Image();
      image.onload = () => {
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.drawImage(image, 0, 0);
        context.restore();
        dirty = true;
      };
      image.src = draft;
    }
  };
}
