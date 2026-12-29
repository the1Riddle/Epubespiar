import test from 'node:test';
import assert from 'node:assert/strict';
import useBookStorage from '../src/composables/useBookStorage.js';
import { getPosition } from '../src/services/library/bookData.js';

test('reopening waits for a previously queued position save', async t => {
  const key = 'readerReadingPositions';
  let position = { version: 2, block: 9 };
  const saved = { version: 2, block: 49 };
  const pendingSave = new Promise(resolve => setImmediate(() => {
    position = saved;
    resolve();
  }));

  // Simulate a previous tab holding the write lock while the reader opens.
  const locks = {
    request(name, options, read) {
      assert.equal(name, key);
      assert.equal(options.mode, 'shared');
      return pendingSave.then(read);
    },
  };
  const local = { get: async () => ({ [key]: { book: position } }) };
  for (const [name, value] of Object.entries({ navigator: { locks }, chrome: { storage: { local } } })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  assert.deepEqual(await getPosition('book', {}), saved);
});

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
