import test from 'node:test';
import assert from 'node:assert/strict';
import { fold } from '../src/services/pagination/fold.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b);

test('horizontal drag reveals half the pull, from flat to exactly the spine', () => {
  for (const distance of [0, 1, 80, 500, 930, 1000]) {
    const { top, bottom, angle, y } = fold(500, 700, distance, 0, false);
    close(top, distance / 2);
    close(bottom, top);
    close(angle, 0);
    close(y, 0);
  }
});

test('the reverse and the page beneath share a crease for any constrained corner', () => {
  const w = 480, h = 740;
  for (const pull of [0.01, 50, 340, 620, 959, 960]) {
    for (const lift of [0, 10, 180, 900]) {
      const { top, bottom, angle, y } = fold(w, h, pull, lift, false);
      const flipped = fold(w, h, pull, lift, true);
      close(flipped.top, bottom);
      close(flipped.bottom, top);
      close(flipped.angle, -angle);
      close(flipped.y, -y);
      assert.ok(top <= w + 1e-7);
      assert.ok(Math.hypot(w - pull, y) <= w + 1e-7);
      // Rotating a point on the clipped back must land on that same point
      // on the stationary sheet. A gap or overlap shows up as a moving seam.
      for (const [u, v] of [[top, 0], [bottom, h]]) {
        const c = Math.cos(2 * angle), s = Math.sin(2 * angle);
        close(pull - u * c - v * s, u);
        close(y - u * s + v * c, v);
      }
    }
  }
});
