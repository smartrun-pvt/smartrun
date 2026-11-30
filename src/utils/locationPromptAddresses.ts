import type { KolkataArea, SavedAddress } from '../types';
import type { MapSearchResult } from '../services/maps/types';

export const MAX_PROMPT_SAVED_ADDRESSES = 3;
export const MAX_PROMPT_SEARCH_RESULTS = 5;

export interface PromptSavedAddressesSelection {
  visibleAddresses: SavedAddress[];
  totalCount: number;
  hiddenCount: number;
}

/**
 * Selects up to `maxCount` (default 3) saved addresses to show inside the startup
 * Current Location popup directly below the Current Location Enable card.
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

/**
 * Filters local Kolkata service areas into MapSearchResult items when online places
 * autocomplete is unavailable or returns no matches for the inline pill search bar.
 */
export function buildPromptLocalSearchResults(
  rawQuery: string,
  areas: KolkataArea[],
  maxResults = MAX_PROMPT_SEARCH_RESULTS
): MapSearchResult[] {
  const query = String(rawQuery || '').trim().slice(0, 120).toLowerCase();
  if (!query || !Array.isArray(areas) || areas.length === 0 || maxResults <= 0) {
    return [];
  }

  const matches: MapSearchResult[] = [];
  for (const area of areas) {
    if (!area || !area.name) continue;
    const nameLower = area.name.toLowerCase();
    const pin = String(area.pincode || '');
    const streetLower = String(area.exactStreet || '').toLowerCase();
    const zoneLower = String(area.zone || '').toLowerCase();

    if (
      nameLower.includes(query) ||
      pin.includes(query) ||
      streetLower.includes(query) ||
      zoneLower.includes(query)
    ) {
      matches.push({
        id: `prompt-area-${area.pincode}-${matches.length}`,
        name: area.name,
        building: area.name,
        road: area.exactStreet || area.name,
        area: area.name,
        secondaryText: `${area.exactStreet ? `${area.exactStreet}, ` : ''}Kolkata, West Bengal • PIN ${area.pincode}`,
        lat: area.lat || 22.5735,
        lng: area.lng || 88.4331,
        pincode: area.pincode,
        provider: 'local'
      });

      if (matches.length >= maxResults) break;
    }
  }

  return matches;
}
