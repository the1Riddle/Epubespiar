import test from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import { useReadingMode } from '../src/composables/reader/useReadingMode.js';

test('continuous is eager and unavailable paged mode never replaces it', async () => {
  const continuous = {};
  const key = ref(null);
  let imports = 0;
  const controller = useReadingMode(continuous, key, async () => {
    imports++;
    return { paginationReady: false, default: {} };
  });
  assert.equal(await controller.selectMode('paged'), false);
  key.value = 'a';
  assert.equal(controller.mode.value, 'continuous');
  assert.equal(await controller.selectMode('unknown'), false);
  assert.equal(imports, 0);
  assert.equal(await controller.selectMode('paged'), false);
  assert.equal(imports, 1);
  assert.equal(controller.renderer.value, continuous);
});

test('late renderer imports cannot override the current book or mode', async () => {
  const key = ref('a');
  const continuous = {}, paged = {};
  const controller = useReadingMode(continuous, key, async () => ({
    paginationReady: true, default: paged,
  }));
  const first = controller.selectMode('paged');
  key.value = 'b';
  assert.equal(await first, false);
  const second = controller.selectMode('paged');
  await controller.selectMode('continuous');
  assert.equal(await second, false);
  assert.equal(controller.renderer.value, continuous);
  assert.equal(await controller.selectMode('paged'), true);
  assert.equal(controller.renderer.value, paged);
  key.value = null;
  assert.equal(controller.renderer.value, continuous);
});
