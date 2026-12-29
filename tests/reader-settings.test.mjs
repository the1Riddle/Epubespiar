import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReaderSettings, readerDefaults } from '../src/composables/reader/useReaderSettings.js';

test('new and upgraded readers auto-add books unless explicitly disabled', () => {
  assert.equal(readerDefaults.autoAddToBookshelf, true);
  const previous = { fontSize: 20, zoomLevel: 1.25, showInlineControls: false };
  assert.deepEqual(normalizeReaderSettings(previous), { ...readerDefaults, ...previous });
  for (const value of [undefined, null, 'false', 0, true]) {
    assert.equal(normalizeReaderSettings({ autoAddToBookshelf: value }).autoAddToBookshelf, true);
  }
  const disabled = { ...readerDefaults, ...previous, autoAddToBookshelf: false };
  assert.deepEqual(normalizeReaderSettings(disabled), disabled);
});
