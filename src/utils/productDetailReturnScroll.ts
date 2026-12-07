export const PRODUCT_DETAIL_RETURN_STORAGE_KEY = 'smartrun_product_more_return_v1';
export const PRODUCT_DETAIL_RETURN_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const PRODUCT_DETAIL_RETURN_MAX_ENTRIES = 15;

export interface MoreProductsReturnAnchor {
  locationKey: string;
  productId: string;
  scrollY: number;
  section: 'more_products';
  savedAt: number;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {}
  return null;
}

export function extractProductIdFromPathname(pathname: string | null | undefined): string | null {
  if (!pathname || typeof pathname !== 'string') return null;
  const match = pathname.match(/^\/(?:(?:electrical|construction)\/)?product\/([^/?#]+)/i);
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1]).trim() || null;
  } catch {
    return match[1].trim() || null;
  }
}

function readAnchorList(storage: StorageLike | null, nowMs: number): MoreProductsReturnAnchor[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(PRODUCT_DETAIL_RETURN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is MoreProductsReturnAnchor => {
        if (!item || typeof item !== 'object') return false;
        const savedAt = Number(item.savedAt);
        const productId = typeof item.productId === 'string' ? item.productId.trim() : '';
        const locationKey = typeof item.locationKey === 'string' ? item.locationKey.trim() : '';
        const scrollY = Number(item.scrollY);
        if (!productId || !locationKey || !Number.isFinite(savedAt) || !Number.isFinite(scrollY)) {
          return false;
        }
        return nowMs - savedAt <= PRODUCT_DETAIL_RETURN_TTL_MS && nowMs - savedAt >= -60_000;
      })
      .slice(-PRODUCT_DETAIL_RETURN_MAX_ENTRIES);
  } catch {
    return [];
  }
}

function writeAnchorList(storage: StorageLike | null, entries: MoreProductsReturnAnchor[]): void {
  if (!storage) return;
  try {
    if (entries.length === 0 && typeof storage.removeItem === 'function') {
      storage.removeItem(PRODUCT_DETAIL_RETURN_STORAGE_KEY);
      return;
    }
    storage.setItem(
      PRODUCT_DETAIL_RETURN_STORAGE_KEY,
      JSON.stringify(entries.slice(-PRODUCT_DETAIL_RETURN_MAX_ENTRIES))
    );
  } catch {}
}

function findMatchingAnchorIndex(
  entries: MoreProductsReturnAnchor[],
  locationKey: string,
  productId: string
): number {
  const cleanKey = (locationKey || '').trim();
  const cleanId = (productId || '').trim();
  if (!cleanId) return -1;

  // 1. Exact history entry match (supports multi-hop chains A -> B -> C -> back to B -> back to A)
  if (cleanKey && cleanKey !== 'default') {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].locationKey === cleanKey && entries[i].productId === cleanId) {
        return i;
      }
    }
  }

  // 2. Fallback when browser/router assigns 'default' key on initial entry
  if (cleanKey === 'default' || !cleanKey) {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].locationKey === 'default' && entries[i].productId === cleanId) {
        return i;
      }
    }
  }

  return -1;
}

/**
 * Records that the user left a product detail page by selecting an item in "More Products".
 * On POP navigation back to this exact product entry, scroll restores to "More Products" instead of top.
 */
export function saveMoreProductsReturnAnchor(
  params: {
    locationKey: string;
    productId: string;
    scrollY: number;
    nowMs?: number;
  },
  storage: StorageLike | null = getDefaultStorage()
): MoreProductsReturnAnchor | null {
  const cleanKey = (params.locationKey || 'default').trim() || 'default';
  const cleanId = String(params.productId || '').trim();
  if (!cleanId) return null;

  const nowMs = params.nowMs ?? Date.now();
  const safeScrollY = Number.isFinite(params.scrollY) ? Math.max(0, Math.round(params.scrollY)) : 0;
  const existing = readAnchorList(storage, nowMs).filter(
    (item) => !(item.locationKey === cleanKey && item.productId === cleanId)
  );

  const entry: MoreProductsReturnAnchor = {
    locationKey: cleanKey,
    productId: cleanId,
    scrollY: safeScrollY,
    section: 'more_products',
    savedAt: nowMs
  };
  existing.push(entry);
  writeAnchorList(storage, existing);
  return entry;
}

/**
 * Peek check (non-destructive) used by App.tsx so global route scroll-to-top
 * does not override returning to the "More Products" section on POP navigation.
 */
export function hasMoreProductsReturnAnchor(
  params: {
    locationKey: string;
    pathname: string;
    navigationType: string;
    nowMs?: number;
  },
  storage: StorageLike | null = getDefaultStorage()
): boolean {
  if (params.navigationType !== 'POP') return false;
  const productId = extractProductIdFromPathname(params.pathname);
  if (!productId) return false;
  const entries = readAnchorList(storage, params.nowMs ?? Date.now());
  return findMatchingAnchorIndex(entries, params.locationKey, productId) >= 0;
}

/**
 * Non-destructive read of a return anchor for the current product history entry.
 * Used during initial effect setup so parent route scroll guards (App.tsx) and
 * React StrictMode double-invocations still observe the anchor before scroll settles.
 */
export function peekMoreProductsReturnAnchor(
  params: {
    locationKey: string;
    productId: string;
    navigationType: string;
    nowMs?: number;
  },
  storage: StorageLike | null = getDefaultStorage()
): MoreProductsReturnAnchor | null {
  if (params.navigationType !== 'POP') return null;
  const cleanId = String(params.productId || '').trim();
  if (!cleanId) return null;

  const nowMs = params.nowMs ?? Date.now();
  const entries = readAnchorList(storage, nowMs);
  const idx = findMatchingAnchorIndex(entries, params.locationKey, cleanId);
  if (idx < 0) return null;
  return entries[idx];
}

/**
 * Consumes (reads and deletes) the one-time return anchor for the current product history entry.
 * Only consumes on POP navigation so forward visits always open at the top of the page.
 */
export function consumeMoreProductsReturnAnchor(
  params: {
    locationKey: string;
    productId: string;
    navigationType: string;
    nowMs?: number;
  },
  storage: StorageLike | null = getDefaultStorage()
): MoreProductsReturnAnchor | null {
  if (params.navigationType !== 'POP') return null;
  const cleanId = String(params.productId || '').trim();
  if (!cleanId) return null;

  const nowMs = params.nowMs ?? Date.now();
  const entries = readAnchorList(storage, nowMs);
  const idx = findMatchingAnchorIndex(entries, params.locationKey, cleanId);
  if (idx < 0) return null;

  const [matched] = entries.splice(idx, 1);
  writeAnchorList(storage, entries);
  return matched;
}

/**
 * Computes the document scrollY position that aligns the "More Products" section
 * cleanly beneath the sticky top navbar.
 */
export function computeMoreProductsScrollTop(params: {
  sectionTopViewport: number;
  currentScrollY: number;
  headerHeight: number;
  paddingTop?: number;
}): number {
  const paddingTop = params.paddingTop ?? 12;
  const headerHeight = Number.isFinite(params.headerHeight) ? Math.max(0, params.headerHeight) : 0;
  const currentY = Number.isFinite(params.currentScrollY) ? Math.max(0, params.currentScrollY) : 0;
  const topViewport = Number.isFinite(params.sectionTopViewport) ? params.sectionTopViewport : 0;
  return Math.max(0, Math.round(currentY + topViewport - headerHeight - paddingTop));
}
