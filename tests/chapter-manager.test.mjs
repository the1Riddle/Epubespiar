import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChapterManager } from '../src/services/epubProcesor/chapterManager.js';
import { createResourceCache } from '../src/services/epubProcesor/resourceCache.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

test('concurrent references share an image until the last owner leaves', async () => {
  const cache = createResourceCache();
  let reads = 0;
  const extract = async () => { reads++; return new Blob(['image']); };
  const urls = await Promise.all([1, 1, 2].map(i => cache.acquire(i, 'image.jpg', extract)));
  assert.equal(reads, 1);
  assert.equal(new Set(urls).size, 1);
  cache.release(1);
  assert.ok(cache.isTrusted(urls[0]));
  cache.release(2);
  assert.ok(!cache.isTrusted(urls[0]));
  await assert.rejects(fetch(urls[0]));
});

test('closing a book invalidates unfinished extraction and revokes active URLs', async () => {
  const cache = createResourceCache();
  const url = await cache.acquire(1, 'a', async () => new Blob());
  const pending = cache.acquire(2, 'b', async () => new Blob());
  cache.dispose();
  assert.equal(await pending, '');
  assert.equal(cache.isTrusted(url), false);
  await assert.rejects(fetch(url));
});

test('a new viewport replaces pending work and preserves the two-read limit', async () => {
  const started = [], published = [], finish = [];
  const manager = createChapterManager(i => new Promise(resolve => {
    started.push(i);
    finish[i] = () => resolve({ body: String(i) });
  }));
  const publish = i => published.push(i);
  manager.request([1, 2, 3], publish);
  manager.request([99, 2, 99], publish);
  assert.deepEqual(started, [1, 2]);
  finish[1]();
  await flush();
  assert.deepEqual(started, [1, 2, 99]);
  assert.deepEqual(published, []);
  finish[99]();
  await flush();
  assert.equal(manager.get(99).body, '99');
  manager.request([2], publish);
  assert.equal(manager.get(99), undefined);
  manager.dispose();
  finish[2]();
  await flush();
  assert.deepEqual(published, [99]);
});

test('a chapter error is retryable without discarding its neighbors', async () => {
  let fail = true;
  const manager = createChapterManager(async i => {
    if (i === 1 && fail) throw new Error('bad chapter');
    return { body: 'ok' };
  });
  manager.request([1, 2], () => {});
  await flush();
  assert.ok(manager.get(1).error);
  assert.equal(manager.get(2).body, 'ok');
  fail = false;
  manager.retry(1);
  await flush();
  assert.equal(manager.get(1).body, 'ok');
  manager.dispose();
});

test('asset budget stops preloading but never blocks the reading window', async () => {
  const manager = createChapterManager(async (index, acquire) => {
    const url = await acquire(String(index), async () => new Blob(['image']));
    return { url };
  }, 1);
  manager.request([0, 1, 2], () => {}, [0]);
  await flush();
  assert.ok(manager.isTrusted(manager.get(0).url));
  assert.equal(manager.get(1), undefined);
  assert.equal(manager.get(2), undefined);
  manager.request([1, 2], () => {}, [1]);
  await flush();
  assert.ok(manager.isTrusted(manager.get(1).url));
  manager.dispose();
});
