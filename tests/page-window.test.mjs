import test from 'node:test';
import assert from 'node:assert/strict';
import { pageWindow, turnTarget } from '../src/services/pagination/pageWindow.js';

for (const stride of [1, 2]) {
  test('visit every page exactly once, then return to the beginning at stride ' + stride, () => {
    const counts = [3, 1, 1, 7, 2];
    const expected = counts.flatMap((n, i) => Array.from({ length: n }, (_, p) => [i, p]));
    const read = target => pageWindow(target, stride, counts.length, i => ({ count: counts[i] })).leaves;
    const forward = [], reverse = [];
    let leaves = read({ index: 0 });
    for (let i = 0; i < expected.length; i++) {
      forward.push(...leaves.map(l => [l.index, l.page]));
      const next = turnTarget(leaves, 1, counts.length);
      if (!next) break;
      leaves = read(next);
    }
    assert.deepEqual(forward, expected);
    for (let i = 0; i < expected.length; i++) {
      reverse.unshift(...leaves.map(l => [l.index, l.page]));
      const prev = turnTarget(leaves, -1, counts.length);
      if (!prev) break;
      leaves = read(prev);
    }
    assert.deepEqual(reverse, expected);
  });
}

test('only request a missing chapter when the spread actually crosses that boundary', () => {
  const measure = i => i === 10 ? { count: 5 } : undefined;
  assert.equal(pageWindow({ index: 10, page: 4 }, 2, 500, measure).missing, 11);
  assert.equal(pageWindow({ index: 10, page: 0, back: true }, 2, 500, measure).missing, 9);
  assert.equal(pageWindow({ index: 10, page: 3 }, 2, 500, measure).leaves.length, 2);
  assert.equal(pageWindow({ index: 10, page: 4 }, 2, 11, measure).leaves.length, 1);
});
