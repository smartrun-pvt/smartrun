import { ElectricalProduct } from '../types/electrical';

export interface ComparisonProductColumn {
  id: string;
  name: string;
  brand: string;
  categoryLabel: string;
  price: number;
  mrp: number;
  ratingAvg: number;
  ratingCount: number;
  description: string;
  imageUrl: string;
  imageUrls: string[];
  isCurrent: boolean;
}

function normalizeToken(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function formatCategoryLabel(product: ElectricalProduct): string {
  const sub = String(product.subcategory || '').trim();
  if (sub && sub.toLowerCase() !== 'general') {
    return sub;
  }
  const cat = String(product.category || '').trim();
  if (!cat) return 'Electrical';
  return cat.charAt(0).toUpperCase() + cat.slice(1);
}

function formatDescriptionSnippet(product: ElectricalProduct): string {
  const raw = String(product.description || '').replace(/\s+/g, ' ').trim();
  if (raw) return raw;
  return `${product.brand || 'Genuine'} ${formatCategoryLabel(product)} for residential and commercial use.`;
}

function pickDiverseBrandsFirst(
  candidates: ElectricalProduct[],
  alreadyIncludedIds: Set<string>,
  needed: number
): ElectricalProduct[] {
  if (needed <= 0 || candidates.length === 0) return [];

  const result: ElectricalProduct[] = [];
  const usedBrands = new Set<string>();
  const deferred: ElectricalProduct[] = [];

  for (const item of candidates) {
    const id = String(item.id);
    if (alreadyIncludedIds.has(id)) continue;
    const brandKey = normalizeToken(item.brand);

    if (brandKey && !usedBrands.has(brandKey)) {
      usedBrands.add(brandKey);
      alreadyIncludedIds.add(id);
      result.push(item);
      if (result.length >= needed) return result;
    } else {
      deferred.push(item);
    }
  }

  for (const item of deferred) {
    const id = String(item.id);
    if (alreadyIncludedIds.has(id)) continue;
    alreadyIncludedIds.add(id);
    result.push(item);
    if (result.length >= needed) return result;
  }

  return result;
}

function getSemanticCategoryGroup(product: ElectricalProduct): string {
  const combined = `${normalizeToken(product.subcategory)} ${normalizeToken(product.name)}`;
  if (/(wire|wiring|cable|\bcord\b|\blan\b|\bcat6\b|\bfrls\b|\bfr-ls\b)/.test(combined)) return 'wires_cables';
  if (/(\bfan\b|\bfans\b|exhaust|pedestal|bldc)/.test(combined)) return 'fans';
  if (/(switch|socket|regulator|modular|dimmer|bell push)/.test(combined)) return 'switches_sockets';
  if (/(\bmcb\b|\brccb\b|\belcb\b|isolator|distribution|\bdb box\b|changeover|breaker)/.test(combined)) return 'mcb_protection';
  if (/(light|\bled\b|bulb|batten|tube|downlight|floodlight|spotlight|lamp)/.test(combined)) return 'lighting';
  if (/(pipe|conduit|\bpvc\b|casing|capping|junction|\bbend\b)/.test(combined)) return 'pipes_conduit';
  if (/(\bcctv\b|camera|\bdvr\b|\bnvr\b|surveillance)/.test(combined)) return 'security';
  if (/(geyser|water heater|inverter|battery|stabilizer|\biron\b|heater|appliance)/.test(combined)) return 'appliances';
  return normalizeToken(product.subcategory) || normalizeToken(product.category) || 'electrical';
}

/**
 * Selects comparison columns with the currently viewed product first,
 * followed by same-category products from different brands (diversified by brand).
 */
export function buildProductComparisonColumns(params: {
  currentProduct: ElectricalProduct;
  catalog: ElectricalProduct[];
  effectivePrice?: number;
  effectiveMrp?: number;
  effectiveImageUrl?: string;
  maxPeers?: number;
}): ComparisonProductColumn[] {
  const { currentProduct, catalog } = params;
  const maxPeers = Math.max(1, params.maxPeers ?? 6);
  const currentId = String(currentProduct.id);
  const currentBrand = normalizeToken(currentProduct.brand);
  const currentSub = normalizeToken(currentProduct.subcategory);
  const currentGroup = getSemanticCategoryGroup(currentProduct);

  const usedIds = new Set<string>([currentId]);
  const others = (Array.isArray(catalog) ? catalog : []).filter(
    (p) => p && String(p.id) !== currentId
  );

  // Tier 1: Exact same subcategory & different brand
  const sameSubDiffBrand = others.filter((p) => {
    const sameSub = Boolean(currentSub) && normalizeToken(p.subcategory) === currentSub;
    const diffBrand = normalizeToken(p.brand) !== currentBrand;
    return sameSub && diffBrand;
  });

  // Tier 2: Same semantic category group (e.g. "Wire" + "FR PVC Wires") & different brand
  const sameGroupDiffBrand = others.filter((p) => {
    const sameGroup = getSemanticCategoryGroup(p) === currentGroup;
    const diffBrand = normalizeToken(p.brand) !== currentBrand;
    return sameGroup && diffBrand;
  });

  // Tier 3: Same semantic category group (any brand) only when fewer than 3 different-brand peers exist
  const sameGroupAnyBrand = others.filter(
    (p) => getSemanticCategoryGroup(p) === currentGroup
  );

  const selectedPeers: ElectricalProduct[] = [];

  selectedPeers.push(
    ...pickDiverseBrandsFirst(sameSubDiffBrand, usedIds, maxPeers - selectedPeers.length)
  );
  if (selectedPeers.length < maxPeers) {
    selectedPeers.push(
      ...pickDiverseBrandsFirst(sameGroupDiffBrand, usedIds, maxPeers - selectedPeers.length)
    );
  }
  if (selectedPeers.length < Math.min(3, maxPeers)) {
    selectedPeers.push(
      ...pickDiverseBrandsFirst(
        sameGroupAnyBrand,
        usedIds,
        Math.min(3, maxPeers) - selectedPeers.length
      )
    );
  }

  const toColumn = (p: ElectricalProduct, isCurrent: boolean): ComparisonProductColumn => {
    const imgs = Array.isArray(p.image_urls) ? p.image_urls.filter(Boolean) : [];
    const primaryImg =
      isCurrent && params.effectiveImageUrl
        ? params.effectiveImageUrl
        : imgs[0] || '';
    const price =
      isCurrent && typeof params.effectivePrice === 'number' && params.effectivePrice > 0
        ? params.effectivePrice
        : Number(p.price || 0);
    const mrp =
      isCurrent && typeof params.effectiveMrp === 'number' && params.effectiveMrp > 0
        ? params.effectiveMrp
        : Number(p.mrp || 0);

    return {
      id: String(p.id),
      name: String(p.name || 'Product').trim(),
      brand: String(p.brand || 'Genuine').trim(),
      categoryLabel: formatCategoryLabel(p),
      price,
      mrp,
      ratingAvg: Number.isFinite(Number(p.rating_avg)) ? Number(p.rating_avg) : 0,
      ratingCount: Number.isFinite(Number(p.rating_count)) ? Math.max(0, Math.round(Number(p.rating_count))) : 0,
      description: formatDescriptionSnippet(p),
      imageUrl: primaryImg,
      imageUrls: primaryImg ? [primaryImg, ...imgs.filter((u) => u !== primaryImg)] : imgs,
      isCurrent
    };
  };

  return [
    toColumn(currentProduct, true),
    ...selectedPeers.map((peer) => toColumn(peer, false))
  ];
}
