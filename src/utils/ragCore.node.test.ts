import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSmartRunKnowledgeBase,
  cosineSimilarity,
  extractPriceConstraint,
  formatRagContextForPrompt,
  rankRagDocuments,
  sanitizeRagQuery,
  sanitizeSafeAppUrl,
  toPublicRagSources
} from './ragCore';
import { KOLKATA_AREAS } from '../data/kolkataAreas';

const SAMPLE_PRODUCTS = [
  {
    id: 'wire-poly-15',
    name: 'Polycab FR-LSH 1.5 Sqmm Copper Wire 90m',
    brand: 'Polycab',
    category: 'electrical',
    subcategory: 'Wire',
    price: 1850,
    mrp: 2250,
    stock_quantity: 45,
    rating_avg: 4.8,
    description: 'Pure electrolytic copper flame retardant low smoke house wire.',
    color_variants: [{ color: 'Red', price: 1850 }, { color: 'Black', price: 1820 }]
  },
  {
    id: 'wire-hav-25',
    name: 'Havells Life Guard 2.5 Sqmm FR PVC Wire',
    brand: 'Havells',
    category: 'electrical',
    subcategory: 'FR PVC Wires',
    price: 3150,
    mrp: 3800,
    stock_quantity: 30,
    rating_avg: 4.9,
    description: 'Ideal for 1.5 Ton AC, geysers, and 16A power circuits.'
  },
  {
    id: 'wire-rr-60',
    name: 'RR Kabel 6.0 Sqmm Heavy Mains Cable 300m',
    brand: 'RR Kabel',
    category: 'electrical',
    subcategory: 'Wire',
    price: 14500,
    mrp: 17000,
    stock_quantity: 12,
    rating_avg: 4.7,
    description: 'Heavy duty main distribution board copper cable.'
  },
  {
    id: 'cement-ultra-53',
    name: 'UltraTech Super 53 Grade Cement 50kg Bag',
    brand: 'UltraTech',
    category: 'construction',
    subcategory: 'Cement',
    price: 410,
    mrp: 460,
    stock_quantity: 200,
    rating_avg: 4.9,
    description: 'Fresh factory-sealed Portland cement for slab and column casting.'
  }
];

test('sanitizeRagQuery strips control characters and caps length; sanitizeSafeAppUrl blocks unsafe schemes', () => {
  assert.equal(sanitizeRagQuery('  hello\x00world\n\t '), 'hello world');
  assert.equal(sanitizeRagQuery('a'.repeat(1500)).length, 1000);
  assert.equal(sanitizeSafeAppUrl('/electrical/product/123'), '/electrical/product/123');
  assert.equal(sanitizeSafeAppUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizeSafeAppUrl('//evil.example/phish'), undefined);
  assert.equal(sanitizeSafeAppUrl('https://evil.example'), undefined);
});

test('extractPriceConstraint parses under/below and above/min constraints', () => {
  assert.deepEqual(extractPriceConstraint('best copper wire under ₹4,000'), {
    maxPrice: 4000,
    minPrice: undefined
  });
  assert.deepEqual(extractPriceConstraint('cable above 5000 and below 15000'), {
    maxPrice: 15000,
    minPrice: 5000
  });
});

test('lexical retrieval matches exact product brand, wire gauge, and respects price constraints', () => {
  const docs = buildSmartRunKnowledgeBase(SAMPLE_PRODUCTS, KOLKATA_AREAS);

  const polycabHits = rankRagDocuments({
    query: 'Polycab 1.5 sq mm wire price under 2500',
    documents: docs,
    topK: 4
  });

  assert.ok(polycabHits.length > 0);
  assert.equal(polycabHits[0].doc.id, 'product-wire-poly-15');
  assert.equal(polycabHits[0].doc.url, '/electrical/product/wire-poly-15');
  assert.equal(polycabHits[0].doc.price, 1850);
});

test('lexical retrieval matches exact Kolkata delivery pincode and store return/refund policies', () => {
  const docs = buildSmartRunKnowledgeBase(SAMPLE_PRODUCTS, KOLKATA_AREAS);

  const pinHits = rankRagDocuments({
    query: 'Do you deliver to 700091 Salt Lake?',
    documents: docs,
    topK: 3
  });
  assert.equal(pinHits[0].doc.id, 'delivery-700091');
  assert.equal(pinHits[0].doc.type, 'delivery');

  const returnHits = rankRagDocuments({
    query: 'What is your 7 day return and refund policy?',
    documents: docs,
    topK: 4
  });
  const topIds = returnHits.map((r) => r.doc.id);
  assert.ok(topIds.includes('policy-returns-replacement') || topIds.includes('policy-refunds'));
});

test('hybrid vector + lexical retrieval boosts semantically aligned documents via cosine similarity', () => {
  const docs = buildSmartRunKnowledgeBase(SAMPLE_PRODUCTS, KOLKATA_AREAS);
  assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-6);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);

  // Query has zero lexical overlap with UltraTech cement ("building slab concrete mix"),
  // but vector embedding aligns tightly with product-cement-ultra-53.
  const embeddings = new Map<string, number[]>([
    ['product-cement-ultra-53', [0.98, 0.12, 0.05]],
    ['product-wire-poly-15', [0.02, 0.99, 0.01]],
    ['product-wire-hav-25', [0.05, 0.95, 0.1]]
  ]);

  const hybridHits = rankRagDocuments({
    query: 'building slab concrete mix',
    documents: docs,
    queryEmbedding: [0.99, 0.1, 0.04],
    embeddingsById: embeddings,
    topK: 3
  });

  assert.ok(hybridHits.length > 0);
  assert.equal(hybridHits[0].doc.id, 'product-cement-ultra-53');
  assert.equal(hybridHits[0].doc.url, '/construction/product/cement-ultra-53');
  assert.ok(hybridHits[0].vectorScore > 0.95);
});

test('formatRagContextForPrompt wraps sources in XML delimiters and toPublicRagSources deduplicates safely', () => {
  const docs = buildSmartRunKnowledgeBase(SAMPLE_PRODUCTS, KOLKATA_AREAS);
  const hits = rankRagDocuments({ query: 'Havells 2.5 sqmm wire', documents: docs, topK: 3 });

  const promptCtx = formatRagContextForPrompt(hits, 4000);
  assert.ok(promptCtx.startsWith('<retrieved_knowledge>'));
  assert.ok(promptCtx.endsWith('</retrieved_knowledge>'));
  assert.ok(promptCtx.includes('Havells Life Guard 2.5 Sqmm'));

  const publicSources = toPublicRagSources(hits, 3);
  assert.ok(publicSources.length >= 1);
  assert.ok(publicSources.every((s) => !s.url || s.url.startsWith('/')));
});
