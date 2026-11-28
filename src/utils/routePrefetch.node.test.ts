import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerRoutePrefetchers,
  prefetchRouteChunk,
  shouldSkipIdlePrefetch,
  scheduleIdlePrefetch,
  resetRoutePrefetcherForTest
} from './routePrefetch.ts';

test('prefetchRouteChunk deduplicates repeated calls for the same route key', async () => {
  resetRoutePrefetcherForTest();
  let callCount = 0;
  registerRoutePrefetchers({
    electrical: async () => {
      callCount += 1;
      return { loaded: true };
    }
  });

  const [first, second, third] = await Promise.all([
    prefetchRouteChunk('electrical'),
    prefetchRouteChunk('electrical'),
    prefetchRouteChunk('electrical')
  ]);

  assert.equal(first, true);
  assert.equal(second, true);
  assert.equal(third, true);
  assert.equal(callCount, 1);
});

test('prefetchRouteChunk evicts cache on transient failure so a later attempt retries cleanly', async () => {
  resetRoutePrefetcherForTest();
  let attempt = 0;
  registerRoutePrefetchers({
    cart: async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('offline');
      }
      return { ok: true };
    }
  });

  const first = await prefetchRouteChunk('cart');
  const second = await prefetchRouteChunk('cart');

  assert.equal(first, false);
  assert.equal(second, true);
  assert.equal(attempt, 2);
});

test('prefetchRouteChunk safely returns false for unknown or empty route keys', async () => {
  resetRoutePrefetcherForTest();
  assert.equal(await prefetchRouteChunk(''), false);
  assert.equal(await prefetchRouteChunk('nonexistent'), false);
});

test('shouldSkipIdlePrefetch respects Save-Data and slow 2G connections', () => {
  assert.equal(shouldSkipIdlePrefetch(null), false);
  assert.equal(shouldSkipIdlePrefetch({ saveData: false, effectiveType: '4g' }), false);
  assert.equal(shouldSkipIdlePrefetch({ saveData: true, effectiveType: '4g' }), true);
  assert.equal(shouldSkipIdlePrefetch({ saveData: false, effectiveType: '2g' }), true);
  assert.equal(shouldSkipIdlePrefetch({ saveData: false, effectiveType: 'slow-2g' }), true);
  assert.equal(shouldSkipIdlePrefetch({ saveData: false, effectiveType: '3g' }), false);
});

test('scheduleIdlePrefetch loads routes sequentially and supports cancellation', async () => {
  resetRoutePrefetcherForTest();
  const loaded: string[] = [];
  registerRoutePrefetchers({
    electrical: async () => {
      loaded.push('electrical');
    },
    construction: async () => {
      loaded.push('construction');
    }
  });

  const cancel = scheduleIdlePrefetch(['electrical', 'construction'], {
    initialDelayMs: 5,
    stepDelayMs: 5,
    connection: { saveData: false, effectiveType: '4g' }
  });

  await new Promise((r) => setTimeout(r, 80));
  cancel();

  assert.deepEqual(loaded, ['electrical', 'construction']);
});

test('scheduleIdlePrefetch skips work when Save-Data is enabled or cancelled immediately', async () => {
  resetRoutePrefetcherForTest();
  let calls = 0;
  registerRoutePrefetchers({
    technicians: async () => {
      calls += 1;
    }
  });

  const cancelSaveData = scheduleIdlePrefetch(['technicians'], {
    initialDelayMs: 5,
    stepDelayMs: 5,
    connection: { saveData: true }
  });
  const cancelImmediate = scheduleIdlePrefetch(['technicians'], {
    initialDelayMs: 25,
    stepDelayMs: 5,
    connection: { saveData: false }
  });
  cancelImmediate();

  await new Promise((r) => setTimeout(r, 50));
  cancelSaveData();

  assert.equal(calls, 0);
});
