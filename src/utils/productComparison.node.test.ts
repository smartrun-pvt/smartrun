import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProductComparisonColumns } from './productComparison';
import type { ElectricalProduct } from '../types/electrical';

function makeProduct(overrides: Partial<ElectricalProduct> & { id: string }): ElectricalProduct {
  return {
    id: overrides.id,
    name: overrides.name ?? `Product ${overrides.id}`,
    brand: overrides.brand ?? 'BrandA',
    category: overrides.category ?? 'electrical',
    subcategory: overrides.subcategory ?? 'Wires & Cables',
    price: overrides.price ?? 1200,
    mrp: overrides.mrp ?? 1500,
    discount_percent: overrides.discount_percent ?? 20,
    description: overrides.description ?? 'Flame retardant copper cable for home wiring.',
    specifications: overrides.specifications ?? {},
    stock_quantity: overrides.stock_quantity ?? 25,
    image_urls: overrides.image_urls ?? [`https://cdn.example.com/${overrides.id}.jpg`],
    rating_avg: overrides.rating_avg ?? 4.7,
    rating_count: overrides.rating_count ?? 40
  };
}

test('places current product first and applies effective variant price and image overrides', () => {
  const current = makeProduct({ id: 'p1', brand: 'RR Kabel', price: 1500, mrp: 1800 });
  const peer = makeProduct({ id: 'p2', brand: 'Havells', price: 1620, mrp: 1950 });

  const cols = buildProductComparisonColumns({
    currentProduct: current,
    catalog: [current, peer],
    effectivePrice: 1550,
    effectiveMrp: 1850,
    effectiveImageUrl: 'https://cdn.example.com/p1-red.jpg'
  });

  assert.equal(cols.length, 2);
  assert.equal(cols[0].id, 'p1');
  assert.equal(cols[0].isCurrent, true);
  assert.equal(cols[0].price, 1550);
  assert.equal(cols[0].mrp, 1850);
  assert.equal(cols[0].imageUrl, 'https://cdn.example.com/p1-red.jpg');
  assert.equal(cols[1].id, 'p2');
  assert.equal(cols[1].isCurrent, false);
});

test('prioritizes same-subcategory products of different brands and diversifies unique brands first', () => {
  const current = makeProduct({ id: 'rr-1', brand: 'RR Kabel', subcategory: 'Wires & Cables' });
  const catalog: ElectricalProduct[] = [
    current,
    makeProduct({ id: 'rr-2', brand: 'RR Kabel', subcategory: 'Wires & Cables' }),
    makeProduct({ id: 'hav-1', brand: 'Havells', subcategory: 'Wires & Cables' }),
    makeProduct({ id: 'hav-2', brand: 'Havells', subcategory: 'Wires & Cables' }),
    makeProduct({ id: 'poly-1', brand: 'Polycab', subcategory: 'Wires & Cables' }),
    makeProduct({ id: 'fino-1', brand: 'Finolex', subcategory: 'Wires & Cables' }),
    makeProduct({ id: 'anc-switch', brand: 'Anchor', subcategory: 'Switches' })
  ];

  const cols = buildProductComparisonColumns({
    currentProduct: current,
    catalog,
    maxPeers: 4
  });

  assert.equal(cols.length, 5);
  assert.deepEqual(
    cols.map((c) => c.id),
    ['rr-1', 'hav-1', 'poly-1', 'fino-1', 'hav-2']
  );
  // Same-brand peer rr-2 should NOT appear when different-brand peers exist
  assert.equal(cols.some((c) => c.id === 'rr-2'), false);
});

test('matches related subcategories in same semantic category group and excludes unrelated categories like Fans and Landscape Lights', () => {
  const current = makeProduct({ id: 'w1', brand: 'RR Kabel', name: 'RR Kabel 1.5 Sqmm Wire', subcategory: 'Wire' });
  const catalog: ElectricalProduct[] = [
    current,
    makeProduct({ id: 'w2', brand: 'Polycab', name: 'Polycab Wire 1.5 Sqmm', subcategory: 'Wire' }),
    makeProduct({ id: 'w3', brand: 'Havells', name: 'Havells Life Guard FR PVC Wire', subcategory: 'FR PVC Wires' }),
    makeProduct({ id: 'fan1', brand: 'Atomberg', name: 'Atomberg Ceiling Fan', subcategory: 'Ceiling Fans' }),
    makeProduct({ id: 'light1', brand: 'Vanart', name: 'Vanart 9W LED Garden Spike Light', subcategory: 'Garden & Landscape Lights' })
  ];

  const cols = buildProductComparisonColumns({
    currentProduct: current,
    catalog,
    maxPeers: 4
  });

  assert.deepEqual(
    cols.map((c) => c.id),
    ['w1', 'w2', 'w3']
  );
  assert.equal(cols.some((c) => c.id === 'fan1' || c.id === 'light1'), false);
});

test('falls back to same-subcategory same-brand only when no other brands exist and never duplicates IDs', () => {
  const current = makeProduct({ id: 'only-1', brand: 'Polycab', subcategory: 'Wires' });
  const catalog: ElectricalProduct[] = [
    current,
    makeProduct({ id: 'only-2', brand: 'Polycab', subcategory: 'Wires' }),
    makeProduct({ id: 'only-3', brand: 'Polycab', subcategory: 'Wires' })
  ];

  const cols = buildProductComparisonColumns({
    currentProduct: current,
    catalog,
    maxPeers: 5
  });

  assert.deepEqual(
    cols.map((c) => c.id),
    ['only-1', 'only-2', 'only-3']
  );
});

test('formats category and description gracefully when fields are missing or General', () => {
  const current = makeProduct({
    id: 'm1',
    brand: 'Legrand',
    category: 'electrical',
    subcategory: 'General',
    description: '   '
  });

  const cols = buildProductComparisonColumns({
    currentProduct: current,
    catalog: [current]
  });

  assert.equal(cols[0].categoryLabel, 'Electrical');
  assert.ok(cols[0].description.includes('Legrand'));
});
