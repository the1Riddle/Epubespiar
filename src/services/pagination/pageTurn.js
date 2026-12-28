// Capture only the visible spread during a committed turn. The old chapter
// can be released as usual, without cloning Shadow DOM or retaining its URLs.
export function createPageTurn(surface, transition, canTurn, commit) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const doc = document.documentElement;
  let drag, active, animation, cancelledClick = false;
  const effect = () => motion.matches ? 'none' : transition();

  function clearDrag() {
    const id = drag?.id;
    drag = null;
    if (id != null && surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    surface.removeAttribute('data-drag');
    surface.style.removeProperty('--pull');
    surface.style.removeProperty('--corner');
  }

  function clearTransition() {
    if (!active) return;
    const previous = active;
    active = null;
    previous.skipTransition();
    doc.removeAttribute('data-reader-turn');
  }

  function cancel() {
    clearDrag();
    clearTransition();
    animation?.cancel();
  }

  function turn(direction) {
    if (drag || !canTurn(direction)) return;
    cancel();
    const type = effect();
    if (type === 'none') return commit(direction);
    const sign = direction > 0 ? 'forward' : 'back';
    if (!document.startViewTransition) {
      commit(direction).then(() => {
        if (!surface.isConnected || effect() === 'none') return;
        const transform = type === 'flip' ? 'perspective(1400px) rotateY(' + direction * 32 + 'deg)'
          : 'translateX(' + direction * 30 + '%)';
        animation = surface.animate([{ transform, opacity: .45 }, { transform: 'none', opacity: 1 }],
          { duration: 220, easing: 'ease-out' });
      });
      return;
    }
    doc.dataset.readerTurn = type + '-' + sign;
    const turn = document.startViewTransition(async () => {
      if (active === turn) await commit(direction);
    });
    active = turn;
    turn.finished.finally(() => {
      if (active !== turn) return;
      active = null;
      doc.removeAttribute('data-reader-turn');
    });
  }

  function down(event) {
    cancelledClick = false;
    if (!event.isPrimary || event.button !== 0 || drag ||
        event.composedPath().some(n => n.matches?.('a,button,input,select,textarea,[contenteditable],pre,table'))) return;
    const rect = surface.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    // Keep the middle of a text page available for ordinary mouse selection.
    if (event.pointerType === 'mouse' && x > .14 && x < .86) return;
    cancel();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, width: rect.width,
      edge: x < .14 ? -1 : x > .86 ? 1 : 0, height: (event.clientY - rect.top) / rect.height };
    if (event.pointerType === 'mouse') event.preventDefault();
  }

  function move(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.direction) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return;
      const dir = dx < 0 ? 1 : -1;
      if (Math.abs(dy) > Math.abs(dx) || !canTurn(dir) || window.getSelection()?.toString()) {
        clearDrag();
        return;
      }
      drag.direction = dir;
      surface.setPointerCapture(event.pointerId);
    }
    drag.distance = Math.max(0, -dx * drag.direction);
    if (effect() === 'none') return;
    const pull = Math.min(.88, drag.distance / drag.width);
    // Middle grabs keep the crease straight. Corner grabs taper the fold.
    const corner = drag.height < .28 ? 1 : drag.height > .72 ? -1 : 0;
    surface.dataset.drag = effect() + (drag.direction === 1 ? '-forward' : '-back');
    surface.style.setProperty('--pull', pull * 100 + '%');
    const slope = Math.min(.8, 1.7 * drag.distance / surface.clientHeight);
    surface.style.setProperty('--corner', corner * Math.atan(slope) + 'rad');
  }

  function up(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const { direction, distance, edge, width } = drag;
    const tap = !direction && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7;
    cancelledClick = !!(direction || edge);
    clearDrag();
    if (distance >= Math.min(90, width * .16)) turn(direction);
    else if (tap && edge && !window.getSelection()?.toString()) turn(edge);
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
  surface.addEventListener('pointercancel', clearDrag, options);
  surface.addEventListener('lostpointercapture', clearDrag, options);
  surface.addEventListener('pointerleave', e => {
    if (!surface.hasPointerCapture(e.pointerId)) clearDrag();
  }, options);
  surface.addEventListener('click', suppressClick, { ...options, capture: true });
  window.addEventListener('blur', cancel, options);
  motion.addEventListener('change', cancel, options);
  return { turn, cancel, dispose() { controller.abort(); cancel(); } };
}
