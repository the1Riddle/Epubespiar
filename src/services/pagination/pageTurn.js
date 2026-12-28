import { fold } from './fold.js';

// Only the two incoming faces move. The current spread stays in place until
// the sheet lands, so cancelling never needs a second navigation or restore.
export function createPageTurn(surface, transition, canTurn, stage, finish) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const effect = () => motion.matches ? 'none' : transition();
  let drag, active, frame, queued, cancelledClick = false;

  function clearDrag() {
    const id = drag?.id;
    drag = null;
    if (id != null && surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    delete surface.dataset.drag;
  }

  function end(commit) {
    if (!active) return;
    const { direction, under, reverse } = active;
    // Vue promotes incoming hosts to live reading surfaces. Remove every
    // frame-local override before measuring their final column offsets.
    for (const face of [under, reverse]) {
      if (!face) continue;
      for (const name of ['clip-path', 'transform', 'transform-origin', '--angle', '--depth', '--shade']) {
        face.style.removeProperty(name);
      }
    }
    surface.style.removeProperty('--move');
    active = null;
    cancelAnimationFrame(frame);
    delete surface.dataset.turn;
    finish(commit ? direction : 0);
    if (queued) {
      const next = queued;
      queued = null;
      frame = requestAnimationFrame(() => turn(next));
    }
  }

  function cancel() {
    clearDrag();
    queued = null;
    cancelAnimationFrame(frame);
    end(false);
  }

  function paint() {
    const { type, direction: dir, width: w, height, stride, progress, lift, bottom, under, reverse } = active;
    if (!under) return;
    if (type === 'slide') {
      surface.style.setProperty('--move', -dir * progress * w * stride + 'px');
      return;
    }
    const pull = progress * 2 * w;
    const crease = fold(w, height, pull, lift, bottom);
    const { angle, depth, y } = crease;
    // The same cut appears on opposite sides of the two printed faces.
    for (const face of [under, reverse]) {
      const right = (face === under) === (dir > 0);
      const x = cut => (right ? w - cut : cut) + 'px';
      const edge = x(0);
      face.style.clipPath = 'polygon(' + edge + ' 0,' + x(crease.top) + ' 0,' +
        x(crease.bottom) + ' 100%,' + edge + ' 100%)';
      face.style.setProperty('--angle', (right ? -1 : 1) * (Math.PI / 2 + angle) + 'rad');
      face.style.setProperty('--depth', depth + 'px');
      face.style.setProperty('--shade', Math.min(1, progress * 12, (1 - progress) * 8));
    }
    reverse.style.transformOrigin = (dir > 0 ? 'left ' : 'right ') + (bottom ? 'bottom' : 'top');
    reverse.style.transform = 'translate(' + dir * (w * stride - pull) + 'px,' + y +
      'px) rotate(' + (-2 * dir * angle) + 'rad)';
  }

  // Continue from the exact drag coordinates, including a reversed drag.
  function settle(commit, automatic = false) {
    const sheet = active;
    sheet.release = { commit, automatic };
    if (!sheet.under) {
      if (!commit) end(false);
      return;
    }
    const from = sheet.progress, lift = sheet.lift;
    const delta = Number(commit) - from;
    if (!delta) return end(commit);
    const duration = sheet.type === 'slide' ? 230 : automatic ? 560 : 120 + Math.abs(delta) * 300;
    const start = performance.now();
    function tick(time) {
      const t = Math.min(1, Math.max(0, (time - start) / duration));
      const eased = automatic ? t * t * (3 - 2 * t) : 1 - (1 - t) ** 3;
      sheet.progress = from + delta * eased;
      sheet.lift = automatic ? sheet.width * .22 * Math.sin(Math.PI * eased) : lift * (1 - eased);
      paint();
      if (t < 1) frame = requestAnimationFrame(tick);
      else end(commit);
    }
    frame = requestAnimationFrame(tick);
  }

  function begin(direction, bottom) {
    const stride = Number(surface.dataset.stride);
    const sheet = active = {
      direction, bottom, stride, type: effect(), progress: 0, lift: 0,
      width: surface.clientWidth / stride, height: surface.clientHeight,
    };
    surface.dataset.turn = sheet.type + (direction === 1 ? '-forward' : '-back');
    stage(direction, () => {
      if (sheet !== active) return;
      sheet.under = surface.querySelector('.under');
      sheet.reverse = surface.querySelector('.reverse');
      paint();
      if (sheet.release) settle(sheet.release.commit, sheet.release.automatic);
    });
  }

  function turn(direction) {
    if (drag) return;
    if (active) { queued = direction; return; }
    if (!canTurn(direction)) return;
    if (effect() === 'none') return finish(direction);
    begin(direction, false);
    settle(true, true);
  }

  function down(event) {
    cancelledClick = false;
    if (!event.isPrimary || event.button !== 0 || drag ||
        event.composedPath().some(n => n.matches?.('a,button,input,select,textarea,[contenteditable],pre,table'))) return;
    const rect = surface.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    // Keep the middle of a text page available for ordinary mouse selection.
    if (event.pointerType === 'mouse' && x > .14 && x < .86) return;
    if (active?.release?.commit) return;
    cancel();
    const y = (event.clientY - rect.top) / rect.height;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, width: rect.width,
      edge: x < .14 ? -1 : x > .86 ? 1 : 0, corner: y < .25 ? 1 : y > .75 ? -1 : 0,
      inset: Math.min(y, 1 - y) * rect.height };
    if (event.pointerType === 'mouse') event.preventDefault();
  }

  function move(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.direction) {
      if (Math.abs(dx) < 7) return;
      const dir = dx < 0 ? 1 : -1;
      if ((event.pointerType === 'touch' && Math.abs(dy) > Math.abs(dx)) || !canTurn(dir) || window.getSelection()?.toString() ||
          (drag.edge && drag.edge !== dir && surface.dataset.stride === '2')) {
        clearDrag();
        return;
      }
      drag.direction = dir;
      surface.setPointerCapture(event.pointerId);
      if (effect() !== 'none') {
        begin(dir, drag.corner < 0);
        surface.dataset.drag = surface.dataset.turn;
      }
    }
    drag.distance = Math.max(0, -dx * drag.direction);
    if (!active) return;
    const span = active.type === 'slide' ? drag.width : active.width * 2;
    active.progress = Math.min(1, drag.distance / span);
    active.lift = drag.corner ? Math.max(0, drag.inset + drag.corner * dy) : 0;
    paint();
  }

  function up(event, cancelled = false) {
    if (!drag || drag.id !== event.pointerId) return;
    const { direction, distance, edge, width } = drag;
    const tap = !direction && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7;
    cancelledClick = !!(direction || edge);
    clearDrag();
    const commit = !cancelled && distance >= Math.min(90, width * .16);
    if (active) settle(commit);
    else if (commit) turn(direction);
    else if (!cancelled && tap && edge && !window.getSelection()?.toString()) turn(edge);
  }

  function suppressClick(event) {
    if (cancelledClick && event.detail) {
      event.preventDefault();
      event.stopPropagation();
      cancelledClick = false;
    }
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  surface.addEventListener('pointerdown', down, options);
  surface.addEventListener('pointermove', move, options);
  surface.addEventListener('pointerup', up, options);
  for (const type of ['pointercancel', 'lostpointercapture', 'pointerleave']) {
    surface.addEventListener(type, e => {
      if (type !== 'pointerleave' || !surface.hasPointerCapture(e.pointerId)) up(e, true);
    }, options);
  }
  surface.addEventListener('click', suppressClick, { ...options, capture: true });
  window.addEventListener('blur', cancel, options);
  motion.addEventListener('change', cancel, options);
  return { turn, cancel, dispose() { controller.abort(); cancel(); } };
}
