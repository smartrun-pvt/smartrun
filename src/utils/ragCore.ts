import type { KolkataArea } from '../types';
import { isConstructionProduct } from './categoryHelper';

export type RagDocType = 'product' | 'policy' | 'delivery' | 'guide';

export interface RagDocument {
  id: string;
  type: RagDocType;
  title: string;
  subtitle?: string;
  brand?: string;
  category?: string;
  price?: number;
  mrp?: number;
  inStock?: boolean;
  url?: string;
  keywords: string[];
  content: string;
  contentHash: string;
}

export interface RagSource {
  id: string;
  type: RagDocType;
  title: string;
  subtitle?: string;
  brand?: string;
  price?: number;
  url?: string;
  score: number;
}

export interface RagRetrievedChunk {
  doc: RagDocument;
  score: number;
  lexicalScore: number;
  vectorScore: number;
}

const MAX_QUERY_LENGTH = 1000;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should',
  'can', 'could', 'may', 'might', 'must', 'shall', 'i', 'me', 'my',
  'we', 'our', 'you', 'your', 'it', 'its', 'they', 'them', 'their',
  'this', 'that', 'these', 'those', 'of', 'in', 'on', 'at', 'to', 'for',
  'with', 'by', 'from', 'about', 'as', 'into', 'or', 'and', 'but', 'if',
  'what', 'which', 'who', 'where', 'when', 'how', 'please', 'tell', 'show',
  'give', 'want', 'need', 'looking', 'any', 'some', 'hi', 'hello', 'hey'
]);

const DOMAIN_SYNONYMS: Record<string, string[]> = {
  wire: ['cable', 'wiring', 'frls'],
  wires: ['wire', 'cable', 'wiring'],
  cable: ['wire', 'wiring'],
  cables: ['wire', 'cable'],
  mcb: ['breaker', 'isolator', 'rccb'],
  breaker: ['mcb', 'rccb'],
  ac: ['air', 'conditioner'],
  geyser: ['heater', 'water'],
  price: ['cost', 'rate', 'mrp', 'rupees'],
  cost: ['price', 'rate'],
  rate: ['price', 'cost'],
  cheap: ['budget', 'price', 'affordable'],
  delivery: ['shipping', 'dispatch', 'express'],
  deliver: ['delivery', 'shipping', 'serviceable'],
  shipping: ['delivery', 'dispatch'],
  return: ['exchange', 'replace', 'replacement', 'refund'],
  refund: ['return', 'cancel', 'cancellation'],
  electrician: ['technician', 'wiring', 'install', 'installation'],
  technician: ['electrician', 'repair', 'install'],
  invoice: ['gst', 'bill', 'tax', 'itc'],
  gst: ['invoice', 'tax', 'itc'],
  cement: ['ultratech', 'construction'],
  steel: ['tmt', 'tiscon', 'rebar', 'construction'],
  tmt: ['steel', 'tiscon', 'rebar'],
  fan: ['fans', 'ceiling', 'exhaust', 'bldc'],
  light: ['led', 'bulb', 'lamp', 'batten']
};

export function sanitizeRagQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY_LENGTH);
}

/**
 * Only permits safe relative in-app paths (blocks javascript:, data:, protocol-relative //, external URLs).
 */
export function sanitizeSafeAppUrl(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return undefined;
  }
  if (/[\u0000-\u001F\u007F<>"'`]/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function simpleStringHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function tokenizeForRag(text: string, expandSynonyms = false): string[] {
  const normalized = String(text || '')
    .toLowerCase()
    .replace(/(\d+(?:\.\d+)?)\s*(?:sq\.?\s*mm|sqmm|mm)/g, '$1 sqmm $1mm')
    .replace(/[^a-z0-9.]+/g, ' ')
    .trim();

  if (!normalized) return [];

  const rawTokens = normalized
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  if (!expandSynonyms) {
    return rawTokens;
  }

  const expanded = new Set<string>(rawTokens);
  for (const token of rawTokens) {
    const syns = DOMAIN_SYNONYMS[token];
    if (syns) {
      for (const s of syns) expanded.add(s);
    }
  }
  return Array.from(expanded);
}

export function extractPriceConstraint(query: string): { maxPrice?: number; minPrice?: number } {
  const clean = String(query || '').toLowerCase().replace(/,/g, '');
  let maxPrice: number | undefined;
  let minPrice: number | undefined;

  const underMatch = clean.match(/(?:under|below|less than|within|max|upto|up to|budget)\s*(?:rs\.?|inr|₹)?\s*(\d{2,7})/);
  if (underMatch) {
    const val = Number(underMatch[1]);
    if (Number.isFinite(val) && val > 0) maxPrice = val;
  }

  const aboveMatch = clean.match(/(?:above|over|more than|min|minimum|at least)\s*(?:rs\.?|inr|₹)?\s*(\d{2,7})/);
  if (aboveMatch) {
    const val = Number(aboveMatch[1]);
    if (Number.isFinite(val) && val > 0) minPrice = val;
  }

  return { maxPrice, minPrice };
}

export function cosineSimilarity(a: number[] | null | undefined, b: number[] | null | undefined): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 0 || normB <= 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function summarizeProductSpecs(specs: unknown): string {
  if (!specs) return '';
  if (typeof specs === 'string') return specs.slice(0, 260);
  if (typeof specs === 'object' && specs !== null) {
    const pairs: string[] = [];
    for (const [k, v] of Object.entries(specs as Record<string, unknown>)) {
      if (v === null || v === undefined || v === '') continue;
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        pairs.push(`${k}: ${v}`);
      } else if (typeof v === 'object' && !Array.isArray(v)) {
        const inner = Object.entries(v as Record<string, unknown>)
          .slice(0, 4)
          .map(([ik, iv]) => `${ik}: ${String(iv)}`)
          .join(', ');
        if (inner) pairs.push(`${k} (${inner})`);
      }
      if (pairs.length >= 8) break;
    }
    return pairs.join('; ').slice(0, 320);
  }
  return '';
}

function summarizeColorVariants(item: any): string {
  const variants = item?.color_variants || item?.colorVariants;
  if (!Array.isArray(variants) || variants.length === 0) return '';
  const parts = variants
    .slice(0, 6)
    .map((v: any) => {
      if (typeof v === 'string') return v;
      const color = v?.color || v?.name;
      const price = Number(v?.price);
      if (!color) return '';
      return Number.isFinite(price) && price > 0 ? `${color} (₹${Math.round(price)})` : String(color);
    })
    .filter(Boolean);
  return parts.length > 0 ? `Available colours/variants: ${parts.join(', ')}.` : '';
}

export function buildStaticStoreKnowledgeDocs(kolkataAreas: KolkataArea[] = []): RagDocument[] {
  const docs: RagDocument[] = [];

  const staticEntries: Array<Omit<RagDocument, 'contentHash'>> = [
    {
      id: 'policy-shipping-delivery',
      type: 'policy',
      title: 'Shipping & 60-Minute Express Delivery Policy',
      subtitle: 'Kolkata & Howrah dispatch from Kasba Hub',
      url: '/shipping-policy',
      keywords: ['shipping', 'delivery', '60 minute', 'express', 'kasba', 'kolkata', 'howrah', 'timings', 'same day', 'dispatch'],
      content:
        'SmartRun (Giriraj Power) dispatches electrical and construction orders directly from our central Kasba warehouse hub in Kolkata. Express orders across serviceable Kolkata and Howrah pincodes (700001-700160 and 711101-711106) are packed in 10-15 minutes and delivered within 30 to 60 minutes (between 8 AM and 9 PM). Live rider tracking is available on the Live Order page.'
    },
    {
      id: 'policy-returns-replacement',
      type: 'policy',
      title: '7-Day Return & Replacement Policy',
      subtitle: 'Factory-sealed items & uncut coils',
      url: '/return-policy',
      keywords: ['return', 'replacement', 'exchange', '7 day', 'damaged', 'defective', 'wrong item', 'wire coil'],
      content:
        'Unused items in original factory-sealed packaging and intact uncut wire coils are eligible for return or exchange within 7 days of delivery. Damaged, defective, or wrong items receive priority doorstep replacement within 24 hours at zero extra cost. Cut-to-length wires or installed electrical fixtures are non-returnable unless defective on arrival.'
    },
    {
      id: 'policy-refunds',
      type: 'policy',
      title: 'Refund Policy & Clearing Timelines',
      subtitle: 'Direct refund to original payment method or UPI',
      url: '/refund-policy',
      keywords: ['refund', 'cancel', 'cancellation', 'upi', 'razorpay', 'bank', 'money back', 'clearing', 'sla'],
      content:
        'Approved refunds are credited directly to your original payment source (UPI, card, or net banking via Razorpay) or verified UPI ID for COD orders. Refunds are initiated immediately upon pickup verification and typically reflect within 24-48 hours for UPI and 3-5 business days for cards/net banking.'
    },
    {
      id: 'policy-gst-payments',
      type: 'policy',
      title: 'GST Tax Invoices, B2B ITC & Payment Methods',
      subtitle: 'UPI, Cards, Net Banking, COD & GSTIN billing',
      url: '/faq',
      keywords: ['gst', 'invoice', 'tax', 'itc', 'input credit', 'b2b', 'payment', 'upi', 'cod', 'cash on delivery', 'razorpay', 'pdf'],
      content:
        'Every SmartRun order includes an official GST Tax Invoice with HSN codes and registered GSTIN. Contractors and businesses can enter their company GSTIN during checkout to claim Input Tax Credit (ITC) and download A4 PDF invoices anytime from Order History. Accepted payment methods: UPI (GPay, PhonePe, Paytm), Credit/Debit Cards, Net Banking, and Cash on Delivery (COD) within serviceable Kolkata zones.'
    },
    {
      id: 'guide-wire-mcb-sizing',
      type: 'guide',
      title: 'Wire Gauge & MCB Breaker Sizing Guide',
      subtitle: 'CESC / WBSEDCL residential & commercial standards',
      url: '/electrical',
      keywords: ['wire', 'gauge', 'sqmm', '1.5', '2.5', '4.0', '6.0', 'mcb', 'breaker', 'ac', 'geyser', 'inverter', 'cesc', 'wbsedcl', '2bhk', '3bhk'],
      content:
        'Standard Kolkata CESC/WBSEDCL copper wire sizing: 1.0 sq mm for inverter/earthing lines; 1.5 sq mm FR-LSH copper wire with 10A MCB for lights and ceiling fans; 2.5 sq mm with 16A/20A C-curve MCB for 1.5 Ton ACs, geysers, refrigerators, and 16A power sockets; 4.0 sq mm with 25A/32A MCB for 2.0 Ton ACs and sub-mains; 6.0 sq mm with 32A/40A DP isolator for main energy meter to distribution board feeds.'
    },
    {
      id: 'guide-technicians',
      type: 'guide',
      title: 'Licensed Electrician & Technician Booking',
      subtitle: 'Verified Kolkata electricians for wiring & repairs',
      url: '/technicians',
      keywords: ['electrician', 'technician', 'book', 'wiring', 'repair', 'install', 'installation', 'fan mounting', 'mcb trip', 'licensed'],
      content:
        'SmartRun offers background-verified, licensed electricians across Kolkata for full house wiring, MCB distribution board upgrades, fan/light installations, switchboard replacements, and emergency fault troubleshooting. Customers can browse verified technician profiles, view specialties and ratings, and book directly from the Technicians tab.'
    },
    {
      id: 'policy-support-contact',
      type: 'policy',
      title: 'SmartRun Contact, Kasba Hub & Human Support Desk',
      subtitle: 'WhatsApp, Helpline & Email support',
      url: '/contact',
      keywords: ['contact', 'support', 'human', 'phone', 'call', 'whatsapp', 'email', 'address', 'kasba', 'warehouse', 'office', 'helpline'],
      content:
        'SmartRun Materials Pvt. Ltd. (Giriraj Power) operates from Kheyadah Village, Bhagabanpur, Kolkata 700150 with central dispatch at Kasba Warehouse Hub, Kolkata. Contact human support via WhatsApp (+91 87774 00280), Support Helpline (+91 90071 68561), or Email (team@smartrun.in) for bulk contractor quotes, order assistance, or urgent dispatch help.'
    },
    {
      id: 'policy-account-deletion',
      type: 'policy',
      title: 'Account Privacy & Deletion Policy',
      subtitle: 'Data privacy and self-service account removal',
      url: '/account-deletion',
      keywords: ['delete account', 'privacy', 'account deletion', 'data', 'remove account'],
      content:
        'Users can review our Privacy Policy or request permanent account deletion from Profile > Account Delete once all active orders are completed and dues are settled. Statutory CGST invoice records are retained strictly as required by Indian tax law.'
    }
  ];

  for (const entry of staticEntries) {
    docs.push({
      ...entry,
      contentHash: simpleStringHash(`${entry.title}|${entry.content}`)
    });
  }

  // Index Kolkata delivery zones cleanly
  if (Array.isArray(kolkataAreas) && kolkataAreas.length > 0) {
    for (const area of kolkataAreas) {
      const id = `delivery-${area.pincode}`;
      const content = `${area.name} (PIN ${area.pincode}, ${area.zone} Kolkata) is serviceable for express delivery in approximately ${area.deliveryMinutes} minutes from ${area.hub}. Exact landmark coverage: ${area.exactStreet || area.name}.`;
      docs.push({
        id,
        type: 'delivery',
        title: `Delivery in ${area.name} (${area.pincode})`,
        subtitle: `~${area.deliveryMinutes} min · ${area.hub}`,
        url: '/delivery-areas',
        keywords: [
          area.pincode,
          area.name.toLowerCase(),
          area.zone.toLowerCase(),
          area.hub.toLowerCase(),
          'delivery',
          'pincode',
          'serviceable',
          'kolkata'
        ],
        content,
        contentHash: simpleStringHash(content)
      });
    }
  }

  return docs;
}

export function buildProductKnowledgeDocs(products: any[]): RagDocument[] {
  if (!Array.isArray(products) || products.length === 0) return [];
  const docs: RagDocument[] = [];

  for (const item of products) {
    if (!item || !item.id) continue;
    const id = String(item.id).trim();
    const name = String(item.name || 'Product').trim();
    const brand = String(item.brand || 'SmartRun').trim();
    const category = String(item.category || 'electrical').trim();
    const subcategory = String(item.subcategory || item.subCategory || item.sub_category || category).trim();
    const price = Math.round(Number(item.price || 0));
    const mrp = Math.round(Number(item.mrp || item.originalPrice || item.original_price || price));
    const discount = mrp > price ? Math.round(((mrp - price) / mrp) * 100) : Number(item.discount_percent || 0);
    const stockQty = Number(item.stock_quantity ?? item.stock_count ?? item.stockCount ?? 10);
    const inStock = stockQty > 0;
    const rating = Number(item.rating_avg || item.rating || 4.8);
    const desc = String(item.description || '').replace(/\s+/g, ' ').trim().slice(0, 320);
    const specSummary = summarizeProductSpecs(item.specifications || item.specs);
    const variantSummary = summarizeColorVariants(item);
    const isConstruction = isConstructionProduct(item);
    const routePrefix = isConstruction ? '/construction/product' : '/electrical/product';
    const url = sanitizeSafeAppUrl(`${routePrefix}/${encodeURIComponent(id)}`);

    const contentParts = [
      `Product: ${name} by ${brand}.`,
      `Category: ${subcategory} (${category}).`,
      `Price: ₹${price.toLocaleString('en-IN')}${mrp > price ? ` (MRP ₹${mrp.toLocaleString('en-IN')}, ${discount}% off)` : ''}.`,
      `Stock: ${inStock ? 'In stock for Kolkata delivery' : 'Currently out of stock'}. Rating: ${rating.toFixed(1)}/5.`,
      variantSummary,
      desc ? `Description: ${desc}` : '',
      specSummary ? `Specifications: ${specSummary}` : ''
    ].filter(Boolean);

    const content = contentParts.join(' ');
    docs.push({
      id: `product-${id}`,
      type: 'product',
      title: name,
      subtitle: `${brand} · ${subcategory}`,
      brand,
      category: subcategory,
      price,
      mrp,
      inStock,
      url,
      keywords: [brand.toLowerCase(), subcategory.toLowerCase(), category.toLowerCase(), name.toLowerCase()],
      content,
      contentHash: simpleStringHash(`${name}|${brand}|${price}|${mrp}|${inStock}|${content}`)
    });
  }

  return docs;
}

export function buildSmartRunKnowledgeBase(
  products: any[],
  kolkataAreas: KolkataArea[] = []
): RagDocument[] {
  return [
    ...buildStaticStoreKnowledgeDocs(kolkataAreas),
    ...buildProductKnowledgeDocs(products)
  ];
}

export interface RankRagParams {
  query: string;
  documents: RagDocument[];
  queryEmbedding?: number[] | null;
  embeddingsById?: Map<string, number[]> | Record<string, number[]> | null;
  topK?: number;
  minScore?: number;
  typeFilter?: RagDocType;
}

function lookupEmbedding(
  store: Map<string, number[]> | Record<string, number[]> | null | undefined,
  docId: string
): number[] | undefined {
  if (!store) return undefined;
  if (store instanceof Map) return store.get(docId);
  return store[docId];
}

/**
 * Hybrid RAG retriever combining BM25-weighted field lexical scoring with
 * dense vector cosine similarity (when embeddings are available).
 */
export function rankRagDocuments(params: RankRagParams): RagRetrievedChunk[] {
  const cleanQuery = sanitizeRagQuery(params.query);
  if (!cleanQuery || !Array.isArray(params.documents) || params.documents.length === 0) {
    return [];
  }

  const topK = Math.max(1, Math.min(20, params.topK ?? 6));
  const candidates = params.typeFilter
    ? params.documents.filter((d) => d.type === params.typeFilter)
    : params.documents;

  if (candidates.length === 0) return [];

  const lowerQuery = cleanQuery.toLowerCase();
  const baseTokens = tokenizeForRag(cleanQuery, false);
  const queryTokens = tokenizeForRag(cleanQuery, true);
  const priceConstraint = extractPriceConstraint(cleanQuery);
  const hasPriceFilter = priceConstraint.maxPrice !== undefined || priceConstraint.minPrice !== undefined;
  const pincodeMatch = cleanQuery.match(/\b(7\d{5})\b/);
  const queriedPincode = pincodeMatch ? pincodeMatch[1] : null;

  // Build IDF across candidate documents for crisp BM25 weighting
  const docCount = candidates.length;
  const docTokenSets = candidates.map((doc) => {
    const tokens = tokenizeForRag(`${doc.title} ${doc.brand || ''} ${doc.category || ''} ${doc.content}`, false);
    const freq = new Map<string, number>();
    for (const t of tokens) {
      freq.set(t, (freq.get(t) || 0) + 1);
    }
    return { doc, tokens, freq, len: Math.max(1, tokens.length) };
  });

  const avgDocLen =
    docTokenSets.reduce((sum, item) => sum + item.len, 0) / Math.max(1, docTokenSets.length);

  const df = new Map<string, number>();
  for (const token of queryTokens) {
    let count = 0;
    for (const d of docTokenSets) {
      if (d.freq.has(token)) count++;
    }
    df.set(token, count);
  }

  const hasVectorQuery = Array.isArray(params.queryEmbedding) && params.queryEmbedding.length > 0;
  let maxLexical = 0;

  const rawScored = docTokenSets.map(({ doc, freq, len }) => {
    let bm25 = 0;
    const k1 = 1.4;
    const b = 0.7;

    const titleLower = doc.title.toLowerCase();
    const brandLower = (doc.brand || '').toLowerCase();
    const categoryLower = (doc.category || '').toLowerCase();

    for (const token of queryTokens) {
      const tf = freq.get(token) || 0;
      const isDirectToken = baseTokens.includes(token);
      const weight = isDirectToken ? 1.0 : 0.45;

      if (tf > 0) {
        const docFreq = df.get(token) || 0;
        const idf = Math.log(1 + (docCount - docFreq + 0.5) / (docFreq + 0.5));
        const denom = tf + k1 * (1 - b + b * (len / avgDocLen));
        bm25 += weight * idf * ((tf * (k1 + 1)) / denom);
      }

      // Field boosts for exact title / brand / category hits
      if (isDirectToken) {
        if (brandLower && brandLower.includes(token)) bm25 += 2.2;
        if (titleLower.includes(token)) bm25 += 1.4;
        if (categoryLower && categoryLower.includes(token)) bm25 += 1.0;
      }
    }

    // Exact phrase & pincode boosts
    if (lowerQuery.length >= 4 && titleLower.includes(lowerQuery)) {
      bm25 += 4.0;
    }
    if (queriedPincode && doc.id === `delivery-${queriedPincode}`) {
      bm25 += 12.0;
    }

    // Price filter bonus / penalty for product queries like "wire under 5000"
    if (hasPriceFilter && doc.type === 'product' && typeof doc.price === 'number' && doc.price > 0) {
      const withinMax = priceConstraint.maxPrice === undefined || doc.price <= priceConstraint.maxPrice;
      const withinMin = priceConstraint.minPrice === undefined || doc.price >= priceConstraint.minPrice;
      if (withinMax && withinMin) {
        bm25 += 1.8;
      } else {
        bm25 *= 0.35;
      }
    }

    if (bm25 > maxLexical) maxLexical = bm25;

    let vectorScore = 0;
    if (hasVectorQuery) {
      const docVec = lookupEmbedding(params.embeddingsById, doc.id);
      if (docVec) {
        vectorScore = Math.max(0, cosineSimilarity(params.queryEmbedding, docVec));
      }
    }

    return { doc, rawLexical: bm25, vectorScore };
  });

  const hasAnyVectors = hasVectorQuery && rawScored.some((r) => r.vectorScore > 0);
  const minScore = params.minScore ?? (hasAnyVectors ? 0.16 : 0.08);

  const combined: RagRetrievedChunk[] = rawScored
    .map((item) => {
      const normLex = maxLexical > 0 ? item.rawLexical / maxLexical : 0;
      const finalScore = hasAnyVectors
        ? normLex * 0.55 + item.vectorScore * 0.45
        : normLex;

      return {
        doc: item.doc,
        score: Number(finalScore.toFixed(4)),
        lexicalScore: Number(normLex.toFixed(4)),
        vectorScore: Number(item.vectorScore.toFixed(4))
      };
    })
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return combined;
}

export function formatRagContextForPrompt(
  chunks: RagRetrievedChunk[],
  maxTotalChars = 6500
): string {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return '<retrieved_knowledge>\nNo specific catalog or policy records matched this query.\n</retrieved_knowledge>';
  }

  const lines: string[] = ['<retrieved_knowledge>'];
  let usedChars = lines[0].length;

  for (let i = 0; i < chunks.length; i++) {
    const { doc, score } = chunks[i];
    const block = [
      `[Source ${i + 1} | type=${doc.type} | relevance=${score.toFixed(2)}]`,
      `Title: ${doc.title}`,
      doc.brand ? `Brand: ${doc.brand}` : '',
      doc.category ? `Category: ${doc.category}` : '',
      typeof doc.price === 'number' ? `Price: ₹${doc.price.toLocaleString('en-IN')}` : '',
      doc.url ? `AppLink: ${doc.url}` : '',
      `Facts: ${doc.content}`
    ]
      .filter(Boolean)
      .join('\n');

    if (usedChars + block.length + 25 > maxTotalChars) break;
    lines.push(block);
    lines.push('---');
    usedChars += block.length + 5;
  }

  lines.push('</retrieved_knowledge>');
  return lines.join('\n');
}

export function toPublicRagSources(
  chunks: RagRetrievedChunk[],
  maxSources = 4
): RagSource[] {
  if (!Array.isArray(chunks) || chunks.length === 0) return [];
  const seen = new Set<string>();
  const sources: RagSource[] = [];

  for (const item of chunks) {
    if (sources.length >= maxSources) break;
    const { doc, score } = item;
    if (seen.has(doc.id)) continue;
    seen.add(doc.id);

    sources.push({
      id: doc.id,
      type: doc.type,
      title: doc.title,
      subtitle: doc.subtitle,
      brand: doc.brand,
      price: doc.price,
      url: sanitizeSafeAppUrl(doc.url),
      score
    });
  }

  return sources;
}
