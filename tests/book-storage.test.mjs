import test from 'node:test';
import assert from 'node:assert/strict';
import useBookStorage from '../src/composables/useBookStorage.js';

test('storage closes each connection after its transaction, including aborts', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor);
    else delete globalThis.indexedDB;
  });
  t.mock.method(console, 'error', () => {});
  let closes = 0;
  let transaction;
  const store = {
    get: () => ({ result: { id: 'book' } }),
    put: () => ({}),
    delete: () => ({}),
    clear: () => ({}),
  };
  const db = {
    transaction() {
      transaction = { objectStore: () => store, error: new Error('aborted') };
      return transaction;
    },
    close() { closes++; },
  };
  const open = () => {
    const request = {};
    queueMicrotask(() => request.onsuccess({ target: { result: db } }));
    return request;
  };
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open } });
  const storage = useBookStorage();
  const operations = [
    () => storage.saveBook({ id: 'book', file: new Blob() }),
    () => storage.getBook('book'),
    () => storage.updateBook('book', {}),
    () => storage.deleteBook('book'),
    () => storage.clearAllBooks(),
  ];
  for (const run of operations) {
    const before = closes;
    const pending = run();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(closes, before);
    transaction.onabort();
    await assert.rejects(pending, /aborted|Failed/);
    assert.equal(closes, before + 1);
  }
});
