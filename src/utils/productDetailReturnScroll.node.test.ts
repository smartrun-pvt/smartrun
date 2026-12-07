import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRODUCT_DETAIL_RETURN_MAX_ENTRIES,
  PRODUCT_DETAIL_RETURN_TTL_MS,
  computeMoreProductsScrollTop,
  consumeMoreProductsReturnAnchor,
  extractProductIdFromPathname,
  hasMoreProductsReturnAnchor,
  peekMoreProductsReturnAnchor,
  saveMoreProductsReturnAnchor,
  type StorageLike
} from './productDetailReturnScroll';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    }
  };
}

test('extractProductIdFromPathname parses electrical, construction, and direct product routes', () => {
  assert.equal(extractProductIdFromPathname('/electrical/product/wire-101'), 'wire-101');
  assert.equal(extractProductIdFromPathname('/construction/product/cement-50'), 'cement-50');
  assert.equal(extractProductIdFromPathname('/product/mcb%2032a'), 'mcb 32a');
  assert.equal(extractProductIdFromPathname('/electrical'), null);
  assert.equal(extractProductIdFromPathname('/'), null);
  assert.equal(extractProductIdFromPathname(null), null);
});

test('child peek does not delete anchor before parent App.tsx checks hasMoreProductsReturnAnchor', () => {
  const storage = createMemoryStorage();
  const t0 = 1_700_000_000_000;

  saveMoreProductsReturnAnchor(
    { locationKey: 'loc-a', productId: 'prod-a', scrollY: 1620, nowMs: t0 },
    storage
  );

  // Child ProductDetailPage effect runs first in React commit
  const peeked = peekMoreProductsReturnAnchor(
    { locationKey: 'loc-a', productId: 'prod-a', navigationType: 'POP', nowMs: t0 + 1000 },
    storage
  );
  assert.ok(peeked);
  assert.equal(peeked.scrollY, 1620);

  // Parent App.tsx effect runs second in the same React commit
  assert.equal(
    hasMoreProductsReturnAnchor(
      {
        locationKey: 'loc-a',
        pathname: '/electrical/product/prod-a',
        navigationType: 'POP',
        nowMs: t0 + 1000
      },
      storage
    ),
    true
  );

  // StrictMode second pass still sees the anchor
  assert.ok(
    peekMoreProductsReturnAnchor(
      { locationKey: 'loc-a', productId: 'prod-a', navigationType: 'POP', nowMs: t0 + 1000 },
      storage
    )
  );

  // Once settled, consuming removes it cleanly
  const consumed = consumeMoreProductsReturnAnchor(
    { locationKey: 'loc-a', productId: 'prod-a', navigationType: 'POP', nowMs: t0 + 1400 },
    storage
  );
  assert.ok(consumed);
  assert.equal(
    hasMoreProductsReturnAnchor(
      {
        locationKey: 'loc-a',
        pathname: '/electrical/product/prod-a',
        navigationType: 'POP',
        nowMs: t0 + 1500
      },
      storage
    ),
    false
  );
});

test('return anchor only triggers on POP navigation and never on PUSH or REPLACE', () => {
  const storage = createMemoryStorage();
  const t0 = 1_700_000_000_000;

  saveMoreProductsReturnAnchor(
    { locationKey: 'loc-a', productId: 'prod-a', scrollY: 1400, nowMs: t0 },
    storage
  );

  assert.equal(
    hasMoreProductsReturnAnchor(
      {
        locationKey: 'loc-a',
        pathname: '/electrical/product/prod-a',
        navigationType: 'PUSH',
        nowMs: t0 + 500
      },
      storage
    ),
    false
  );
  assert.equal(
    peekMoreProductsReturnAnchor(
      { locationKey: 'loc-a', productId: 'prod-a', navigationType: 'REPLACE', nowMs: t0 + 500 },
      storage
    ),
    null
  );
  assert.equal(
    consumeMoreProductsReturnAnchor(
      { locationKey: 'loc-a', productId: 'prod-a', navigationType: 'PUSH', nowMs: t0 + 500 },
      storage
    ),
    null
  );

  // Still available when the user actually navigates POP
  assert.equal(
    hasMoreProductsReturnAnchor(
      {
        locationKey: 'loc-a',
        pathname: '/electrical/product/prod-a',
        navigationType: 'POP',
        nowMs: t0 + 600
      },
      storage
    ),
    true
  );
});

test('multi-hop More Products chain A -> B -> C restores B then A independently', () => {
  const storage = createMemoryStorage();
  const t0 = 1_700_000_000_000;

  // User on A clicks B in More Products
  saveMoreProductsReturnAnchor(
    { locationKey: 'key-a', productId: 'prod-a', scrollY: 1500, nowMs: t0 },
    storage
  );
  // User on B clicks C in More Products
  saveMoreProductsReturnAnchor(
    { locationKey: 'key-b', productId: 'prod-b', scrollY: 1850, nowMs: t0 + 5000 },
    storage
  );

  // Back from C -> B
  const backToB = consumeMoreProductsReturnAnchor(
    { locationKey: 'key-b', productId: 'prod-b', navigationType: 'POP', nowMs: t0 + 8000 },
    storage
  );
  assert.equal(backToB?.productId, 'prod-b');
  assert.equal(backToB?.scrollY, 1850);

  // Back from B -> A
  const backToA = consumeMoreProductsReturnAnchor(
    { locationKey: 'key-a', productId: 'prod-a', navigationType: 'POP', nowMs: t0 + 10000 },
    storage
  );
  assert.equal(backToA?.productId, 'prod-a');
  assert.equal(backToA?.scrollY, 1500);
});

test('expired anchors are ignored and entry count is capped', () => {
  const storage = createMemoryStorage();
  const t0 = 1_700_000_000_000;

  saveMoreProductsReturnAnchor(
    { locationKey: 'old-key', productId: 'old-prod', scrollY: 1000, nowMs: t0 },
    storage
  );

  assert.equal(
    peekMoreProductsReturnAnchor(
      {
        locationKey: 'old-key',
        productId: 'old-prod',
        navigationType: 'POP',
        nowMs: t0 + PRODUCT_DETAIL_RETURN_TTL_MS + 1000
      },
      storage
    ),
    null
  );

  // Fill beyond max cap
  const t1 = t0 + PRODUCT_DETAIL_RETURN_TTL_MS + 2000;
  for (let i = 0; i < PRODUCT_DETAIL_RETURN_MAX_ENTRIES + 5; i++) {
    saveMoreProductsReturnAnchor(
      { locationKey: `k-${i}`, productId: `p-${i}`, scrollY: 500 + i, nowMs: t1 + i },
      storage
    );
  }

  // Earliest entry should have been evicted; latest entry should exist
  assert.equal(
    peekMoreProductsReturnAnchor(
      { locationKey: 'k-0', productId: 'p-0', navigationType: 'POP', nowMs: t1 + 100 },
      storage
    ),
    null
  );
  assert.equal(
    peekMoreProductsReturnAnchor(
      {
        locationKey: `k-${PRODUCT_DETAIL_RETURN_MAX_ENTRIES + 4}`,
        productId: `p-${PRODUCT_DETAIL_RETURN_MAX_ENTRIES + 4}`,
        navigationType: 'POP',
        nowMs: t1 + 100
      },
      storage
    )?.scrollY,
    500 + PRODUCT_DETAIL_RETURN_MAX_ENTRIES + 4
  );
});

test('computeMoreProductsScrollTop aligns section below sticky header and clamps at 0', () => {
  assert.equal(
    computeMoreProductsScrollTop({
      sectionTopViewport: 1920,
      currentScrollY: 0,
      headerHeight: 56,
      paddingTop: 12
    }),
    1852
  );
  assert.equal(
    computeMoreProductsScrollTop({
      sectionTopViewport: -240,
      currentScrollY: 2100,
      headerHeight: 60,
      paddingTop: 12
    }),
    1788
  );
  assert.equal(
    computeMoreProductsScrollTop({
      sectionTopViewport: 20,
      currentScrollY: 0,
      headerHeight: 100,
      paddingTop: 12
    }),
    0
  );
});
