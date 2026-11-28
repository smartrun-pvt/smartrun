import type { SavedAddress } from '../types';

export const MAX_PROMPT_SAVED_ADDRESSES = 3;

export interface PromptSavedAddressesSelection {
  visibleAddresses: SavedAddress[];
  totalCount: number;
  hiddenCount: number;
}

/**
 * Selects up to `maxCount` (default 3) saved addresses to show inside the startup
 * Current Location popup below the manual search bar.
 * - Strictly returns empty when the user is not logged in.
 * - Filters invalid entries and deduplicates by address id.
 * - Prioritizes the currently active address first if present in the user's saved list.
 */
export function selectPromptSavedAddresses(params: {
  isLoggedIn: boolean;
  savedAddresses?: SavedAddress[] | null;
  activeAddress?: SavedAddress | null;
  maxCount?: number;
}): PromptSavedAddressesSelection {
  const { isLoggedIn, savedAddresses, activeAddress } = params;
  const maxCount = Math.max(0, Math.floor(params.maxCount ?? MAX_PROMPT_SAVED_ADDRESSES));

  if (!isLoggedIn || !Array.isArray(savedAddresses) || savedAddresses.length === 0 || maxCount === 0) {
    return { visibleAddresses: [], totalCount: 0, hiddenCount: 0 };
  }

  const deduped: SavedAddress[] = [];
  const seenIds = new Set<string>();

  for (const addr of savedAddresses) {
    if (!addr || typeof addr.id !== 'string' || !addr.id.trim()) continue;
    if (seenIds.has(addr.id)) continue;
    seenIds.add(addr.id);
    deduped.push(addr);
  }

  if (deduped.length === 0) {
    return { visibleAddresses: [], totalCount: 0, hiddenCount: 0 };
  }

  let ordered = deduped;
  if (activeAddress?.id) {
    const activeIndex = deduped.findIndex((a) => a.id === activeAddress.id);
    if (activeIndex > 0) {
      ordered = [
        deduped[activeIndex],
        ...deduped.slice(0, activeIndex),
        ...deduped.slice(activeIndex + 1)
      ];
    }
  }

  const visibleAddresses = ordered.slice(0, maxCount);
  return {
    visibleAddresses,
    totalCount: ordered.length,
    hiddenCount: Math.max(0, ordered.length - visibleAddresses.length)
  };
}

/**
 * Formats a concise single-line summary of a saved address for the startup location popup.
 */
export function formatPromptSavedAddressLine(addr: SavedAddress): string {
  const primaryHouse = (addr.houseName || addr.houseFlat || '').trim();
  const road = (addr.buildingRoad || '').trim();
  const areaName = (addr.area?.name || '').trim();

  const parts: string[] = [];
  for (const part of [primaryHouse, road, areaName]) {
    if (!part) continue;
    if (!parts.some((existing) => existing.toLowerCase() === part.toLowerCase())) {
      parts.push(part);
    }
  }

  return parts.join(', ') || 'Kolkata';
}
