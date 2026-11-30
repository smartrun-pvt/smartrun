import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  MapPin,
  Search,
  Home,
  Briefcase,
  Building2,
  ChevronRight,
  Loader2,
  Check,
  Navigation
} from 'lucide-react';
import { KolkataArea, SavedAddress } from '../types';
import { KOLKATA_AREAS } from '../data/kolkataAreas';
import type { MapSearchResult } from '../services/maps/types';
import { ACTIVE_SAVED_ADDRESS_KEY, getActiveAddressStorageKey, safeSetItem, safeRemoveItem } from '../services/supabaseService';
import { useBottomSheetDismiss } from '../hooks/useBottomSheetDismiss';
import {
  getResilientCurrentPosition,
  resolveAreaFromCoordinates,
  reverseGeocodeWithFallback
} from '../utils/geolocationHelper';
import {
  MAX_PROMPT_SAVED_ADDRESSES,
  MAX_PROMPT_SEARCH_RESULTS,
  selectPromptSavedAddresses,
  formatPromptSavedAddressLine,
  buildPromptLocalSearchResults
} from '../utils/locationPromptAddresses';
import { showToast } from '../utils/toast';

interface DeviceLocationPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  isLoggedIn?: boolean;
  savedAddresses: SavedAddress[];
  currentArea: KolkataArea;
  activeAddress?: SavedAddress | null;
  onSelectArea: (area: KolkataArea, address?: SavedAddress) => void;
  onOpenManualSearch: () => void;
}

export const DeviceLocationPromptModal = ({
  isOpen,
  onClose,
  isLoggedIn = true,
  savedAddresses,
  currentArea,
  activeAddress,
  onSelectArea,
  onOpenManualSearch
}: DeviceLocationPromptModalProps) => {
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MapSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectingResultId, setSelectingResultId] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchSectionRef = useRef<HTMLDivElement>(null);
  const searchSeqRef = useRef(0);

  // Drag down to dismiss on mobile
  const {
    handleTouchStart: handleSheetTouchStart,
    handleTouchMove: handleSheetTouchMove,
    handleTouchEnd: handleSheetTouchEnd,
    dragStyle
  } = useBottomSheetDismiss({
    onClose,
    disabled: !isOpen
  });

  // Reset inline search state when popup closes
  useEffect(() => {
    if (!isOpen) {
      searchSeqRef.current += 1;
      setSearchQuery('');
      setSearchResults([]);
      setIsSearching(false);
      setSelectingResultId(null);
    }
  }, [isOpen]);

  // Live debounced search for the bottom pill-shaped search bar
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = searchQuery.trim().slice(0, 120);
    const reqId = ++searchSeqRef.current;

    if (!trimmed) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const { mapManager } = await import('../services/maps');
        const bias =
          currentArea?.lat && currentArea?.lng
            ? { lat: currentArea.lat, lng: currentArea.lng }
            : { lat: 22.5726, lng: 88.3639 };
        const remoteResults = await mapManager.searchPlaces(trimmed, bias);
        if (searchSeqRef.current !== reqId) return;

        if (Array.isArray(remoteResults) && remoteResults.length > 0) {
          setSearchResults(remoteResults.slice(0, MAX_PROMPT_SEARCH_RESULTS));
          setIsSearching(false);
          return;
        }
      } catch (err) {
        console.warn('[DeviceLocationPromptModal] Inline search notice:', err);
      }

      if (searchSeqRef.current !== reqId) return;
      setSearchResults(buildPromptLocalSearchResults(trimmed, KOLKATA_AREAS, MAX_PROMPT_SEARCH_RESULTS));
      setIsSearching(false);
    }, 220);

    return () => {
      clearTimeout(timer);
    };
  }, [isOpen, searchQuery, currentArea?.lat, currentArea?.lng]);

  if (!isOpen) return null;

  const handleEnableLocation = async () => {
    setGpsLoading(true);
    setGpsError(null);

    try {
      // Multi-tier resilient positioning: triggers Android/browser runtime permission ONLY on Enable tap
      const pos = await getResilientCurrentPosition();
      const lat = pos.lat;
      const lng = pos.lng;

      // Safe reverse geocoding: primary Google Maps provider with Nominatim fallback
      let street = '';
      let pincode = '';
      try {
        const { mapManager } = await import('../services/maps');
        const revRes = await mapManager.reverseGeocode({ lat, lng });
        street = revRes.street || revRes.formattedAddress || '';
        pincode = revRes.pincode && /^\d{6}$/.test(revRes.pincode) ? revRes.pincode : '';
      } catch {
        const fallback = await reverseGeocodeWithFallback(lat, lng, 3500);
        street = fallback.street;
        pincode = fallback.pincode || '';
      }

      const appliedArea: KolkataArea = resolveAreaFromCoordinates(lat, lng, street, pincode);

      setGpsLoading(false);

      try {
        safeRemoveItem(getActiveAddressStorageKey());
        safeRemoveItem(ACTIVE_SAVED_ADDRESS_KEY);
      } catch (e) {
        console.error(e);
      }

      showToast(`Location detected: ${appliedArea.exactStreet || appliedArea.name}`, 'success');
      onSelectArea(appliedArea, undefined);
      onClose();
    } catch (err: any) {
      setGpsLoading(false);
      console.warn('Resilient geolocation error:', err);

      if (err?.code === 1 || String(err?.message || '').toLowerCase().includes('denied')) {
        setGpsError(
          'Location access is denied. You can allow location in your device/app settings, or choose your delivery area below.'
        );
      } else {
        setGpsError(
          'Location timed out or GPS signal is weak indoors. You can pick an area below or search manually.'
        );
      }
    }
  };

  const handleSelectDefaultHub = () => {
    const central = KOLKATA_AREAS[0]; // Kasba / Kolkata Central hub
    try {
      safeRemoveItem(getActiveAddressStorageKey());
      safeRemoveItem(ACTIVE_SAVED_ADDRESS_KEY);
    } catch (e) {
      console.error(e);
    }
    onSelectArea(central, undefined);
    onClose();
  };

  const handleSelectAddress = (addr: SavedAddress) => {
    try {
      safeSetItem(getActiveAddressStorageKey(), JSON.stringify(addr));
      safeSetItem(ACTIVE_SAVED_ADDRESS_KEY, JSON.stringify(addr));
    } catch (e) {
      console.error(e);
    }

    const label = addr.houseName || addr.houseFlat || addr.area?.name || 'Saved address';
    showToast(`Delivery address set to ${label}`, 'success');
    onSelectArea(addr.area, addr);
    onClose();
  };

  const handleSelectSearchResult = async (result: MapSearchResult) => {
    if (selectingResultId) return;
    setSelectingResultId(result.id);

    try {
      let lat = result.lat;
      let lng = result.lng;
      let pincode = result.pincode || '';

      if (result.placeId && (!lat || !lng)) {
        try {
          const { mapManager } = await import('../services/maps');
          const details = await Promise.race([
            mapManager.getPlaceDetails(result.placeId),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500))
          ]);
          if (details) {
            lat = details.lat || lat;
            lng = details.lng || lng;
            if (details.pincode) pincode = details.pincode;
          }
        } catch (err) {
          console.warn('[DeviceLocationPromptModal] Place details fallback:', err);
        }
      }

      const finalLat = lat || 22.5735;
      const finalLng = lng || 88.4331;
      const streetLabel = result.name || result.road || result.area || '';
      const appliedArea = resolveAreaFromCoordinates(finalLat, finalLng, streetLabel, pincode);

      try {
        safeRemoveItem(getActiveAddressStorageKey());
        safeRemoveItem(ACTIVE_SAVED_ADDRESS_KEY);
      } catch (e) {
        console.error(e);
      }

      showToast(`Location set to ${appliedArea.exactStreet || appliedArea.name}`, 'success');
      onSelectArea(appliedArea, undefined);
      onClose();
    } catch (err) {
      console.warn('[DeviceLocationPromptModal] Select search result failed:', err);
      showToast('Could not select that location. Please try another.', 'error');
    } finally {
      setSelectingResultId(null);
    }
  };

  const {
    visibleAddresses: promptSavedAddresses,
    totalCount: totalSavedCount,
    hiddenCount: hiddenSavedCount
  } = selectPromptSavedAddresses({
    isLoggedIn,
    savedAddresses,
    activeAddress,
    maxCount: MAX_PROMPT_SAVED_ADDRESSES
  });

  const getTagIcon = (tag: SavedAddress['tag']) => {
    switch (tag) {
      case 'home':
        return <Home className="w-4 h-4 text-rose-600" />;
      case 'work':
        return <Briefcase className="w-4 h-4 text-amber-600" />;
      case 'hotel':
        return <Building2 className="w-4 h-4 text-indigo-600" />;
      default:
        return <MapPin className="w-4 h-4 text-rose-600" />;
    }
  };

  const getTagTitle = (addr: SavedAddress) => {
    if (addr.tag === 'home') return 'Home';
    if (addr.tag === 'work') return 'Work';
    if (addr.tag === 'hotel') return 'Hotel / Site';
    return addr.tagLabel || 'Saved Location';
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end items-center bg-black/65 backdrop-blur-[4px] transition-opacity animate-in fade-in duration-200 p-0 sm:p-4">
      {/* Backdrop click to dismiss */}
      <div
        className="absolute inset-0 -z-10 cursor-pointer"
        onClick={onClose}
        aria-label="Dismiss location prompt"
      />

      {/* Floating Circular Close Button */}
      <button
        type="button"
        onClick={onClose}
        className="mb-3 w-10 h-10 rounded-full bg-[#1e293b]/95 hover:bg-slate-950 text-white shadow-xl flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer border border-white/15"
        title="Close"
        aria-label="Close location prompt"
      >
        <X className="w-4.5 h-4.5 stroke-[2.5]" />
      </button>

      {/* Bottom Sheet Container - Perfectly fitted for mobile phone screens */}
      <div
        id="device-location-prompt-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Choose delivery location"
        style={dragStyle}
        className="w-full max-w-lg bg-white rounded-t-[28px] sm:rounded-3xl shadow-2xl overflow-hidden border border-slate-200/80 animate-in slide-in-from-bottom duration-300 flex flex-col max-h-[85vh] sm:max-h-[80vh] text-slate-900"
      >
        {/* Drag Down Handle on Mobile */}
        <div
          onTouchStart={handleSheetTouchStart}
          onTouchMove={handleSheetTouchMove}
          onTouchEnd={handleSheetTouchEnd}
          className="w-full flex flex-col items-center justify-center pt-3 pb-1.5 sm:hidden cursor-grab active:cursor-grabbing touch-none select-none"
        >
          <div className="w-12 h-1.5 bg-slate-200 rounded-full hover:bg-slate-300 transition-colors" />
        </div>

        <div className="p-4 sm:p-5 space-y-3 sm:space-y-3.5 overflow-y-auto no-scrollbar pb-6 sm:pb-5">

          {/* Card 1: Current Location with Soft Pink Pin Circle & Enable Pill Button */}
          <div className="bg-white rounded-2xl px-3.5 py-3.5 border border-slate-200/80 shadow-[0_1px_4px_rgba(15,23,42,0.04)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {/* Soft Pink Circular Location Pin */}
              <div className="relative flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-rose-50 border border-rose-100/80 flex-shrink-0">
                <svg
                  className="w-5 h-5 sm:w-5.5 sm:h-5.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M12 2C8.13401 2 5 5.13401 5 9C5 14.18 11.16 21.32 11.45 21.65C11.74 21.98 12.26 21.98 12.55 21.65C12.84 21.32 19 14.18 19 9C19 5.13401 15.866 2 12 2Z"
                    fill="#f43f5e"
                  />
                  <ellipse
                    cx="12"
                    cy="8.8"
                    rx="2.8"
                    ry="2.8"
                    fill="white"
                  />
                </svg>
              </div>

              <div className="min-w-0">
                <h3 className="text-[15px] sm:text-base font-black text-slate-900 tracking-tight leading-none truncate">
                  Current location
                </h3>
              </div>
            </div>

            {/* Enable Action Pill Button */}
            <button
              type="button"
              id="enable-device-location-btn"
              onClick={handleEnableLocation}
              disabled={gpsLoading}
              className="px-5 py-2 rounded-full bg-gradient-to-r from-[#ff244f] via-[#f43f5e] to-[#ff3b5c] hover:brightness-105 active:scale-95 text-white font-bold text-xs sm:text-sm tracking-tight shadow-[0_6px_16px_-4px_rgba(244,63,94,0.55)] transition-all cursor-pointer shrink-0 disabled:opacity-75 flex items-center gap-1.5 min-h-[38px]"
            >
              {gpsLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Enabling...</span>
                </>
              ) : (
                <span>Enable</span>
              )}
            </button>
          </div>

          {/* GPS Error message if permission denied or timed out */}
          {gpsError && (
            <div className="p-3 bg-amber-50 border border-amber-200/90 rounded-2xl text-amber-900 text-xs font-medium space-y-2">
              <p className="leading-relaxed">{gpsError}</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSelectDefaultHub}
                  className="px-2.5 py-1 bg-amber-200/80 hover:bg-amber-300 text-amber-900 rounded-lg text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1"
                >
                  <Navigation className="w-3 h-3" />
                  <span>Set Central Kolkata</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    searchInputRef.current?.focus();
                    searchSectionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                  }}
                  className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 rounded-lg text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1"
                >
                  <Search className="w-3 h-3" />
                  <span>Search Area</span>
                </button>
              </div>
            </div>
          )}

          {/* Card 2: Saved Addresses directly below Current Location (max 3 shown when logged in) */}
          {promptSavedAddresses.length > 0 && (
            <div id="device-location-saved-addresses" className="space-y-2 pt-0.5">
              <div className="flex items-center justify-between px-1">
                <h4 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Saved Addresses
                </h4>
                {hiddenSavedCount > 0 && (
                  <button
                    type="button"
                    id="device-location-view-all-addresses-btn"
                    onClick={() => {
                      onClose();
                      onOpenManualSearch();
                    }}
                    className="text-xs font-bold text-[#f43f5e] hover:text-[#e11d48] transition-colors cursor-pointer"
                  >
                    View all ({totalSavedCount})
                  </button>
                )}
              </div>

              <div className="bg-white rounded-2xl p-1.5 shadow-[0_1px_4px_rgba(15,23,42,0.04)] divide-y divide-slate-100 border border-slate-200/80">
                {promptSavedAddresses.map((addr) => {
                  const isSelected = activeAddress?.id === addr.id;
                  const shortAddress = formatPromptSavedAddressLine(addr);
                  return (
                    <button
                      type="button"
                      key={addr.id}
                      data-saved-address-id={addr.id}
                      onClick={() => handleSelectAddress(addr)}
                      className={`w-full p-2.5 sm:p-3 rounded-xl transition-[background-color,transform] active:scale-[0.99] cursor-pointer flex items-center justify-between gap-3 text-left group ${
                        isSelected
                          ? 'bg-rose-50/70 font-medium'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 overflow-hidden min-w-0">
                        <div className="w-9 h-9 rounded-full bg-rose-50 border border-rose-100/80 flex items-center justify-center shrink-0">
                          {getTagIcon(addr.tag)}
                        </div>
                        <div className="overflow-hidden min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                              {getTagTitle(addr)}
                            </span>
                          </div>
                          <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                            {shortAddress}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isSelected ? (
                          <div className="w-5 h-5 rounded-full bg-[#f43f5e] text-white flex items-center justify-center shadow-xs">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </div>
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900 group-hover:translate-x-0.5 transition-transform" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Card 3 (Last): Direct Pill-Shaped Search Location Manually Bar */}
          <div ref={searchSectionRef} id="device-location-manual-search-section" className="space-y-2 pt-0.5">
            <div
              id="search-location-manually-trigger"
              className="w-full rounded-full bg-slate-50/90 focus-within:bg-white border border-slate-200/90 focus-within:border-[#f43f5e]/60 focus-within:ring-2 focus-within:ring-rose-500/15 px-3.5 py-2 min-h-[50px] shadow-[0_1px_4px_rgba(15,23,42,0.04)] transition-all flex items-center gap-2.5"
            >
              <div className="w-8 h-8 rounded-full bg-rose-50 border border-rose-100/80 text-[#f43f5e] flex items-center justify-center shrink-0">
                <Search className="w-4 h-4 stroke-[2.3]" />
              </div>

              <input
                ref={searchInputRef}
                id="search-location-manually-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => {
                  requestAnimationFrame(() => {
                    searchSectionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                  });
                }}
                placeholder="Search location manually"
                aria-label="Search location manually"
                enterKeyHint="search"
                autoComplete="off"
                maxLength={120}
                className="w-full bg-transparent py-1 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />

              {isSearching ? (
                <Loader2 className="w-4 h-4 text-[#f43f5e] animate-spin shrink-0 mr-1" />
              ) : searchQuery.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear location search"
                  className="w-6 h-6 rounded-full bg-slate-200/80 hover:bg-slate-300 text-slate-600 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5 stroke-[2.5]" />
                </button>
              ) : null}
            </div>

            {/* Live Inline Search Results Dropdown */}
            {searchQuery.trim().length > 0 && (
              <div
                id="device-location-search-results"
                className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_6px_20px_-6px_rgba(15,23,42,0.12)] divide-y divide-slate-100 overflow-hidden"
              >
                {isSearching && searchResults.length === 0 ? (
                  <div className="px-4 py-3.5 flex items-center gap-2.5 text-xs font-medium text-slate-500">
                    <Loader2 className="w-3.5 h-3.5 text-[#f43f5e] animate-spin shrink-0" />
                    <span>Searching locations...</span>
                  </div>
                ) : searchResults.length > 0 ? (
                  <>
                    <div className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                      {searchResults.map((result) => {
                        const isSelecting = selectingResultId === result.id;
                        return (
                          <button
                            key={result.id}
                            type="button"
                            disabled={Boolean(selectingResultId)}
                            onClick={() => handleSelectSearchResult(result)}
                            className="w-full px-3.5 py-2.5 hover:bg-slate-50 active:bg-rose-50/50 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer disabled:opacity-60"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 rounded-full bg-rose-50 border border-rose-100/80 text-[#f43f5e] flex items-center justify-center shrink-0">
                                {isSelecting ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <MapPin className="w-3.5 h-3.5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                                  {result.name}
                                </p>
                                {result.secondaryText && (
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {result.secondaryText}
                                  </p>
                                )}
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenManualSearch();
                      }}
                      className="w-full px-3.5 py-2.5 bg-slate-50/80 hover:bg-slate-100/80 transition-colors flex items-center justify-between text-xs font-bold text-[#f43f5e] cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <Navigation className="w-3.5 h-3.5" />
                        <span>Pick exact spot on map</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-slate-500">
                      No exact match found
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenManualSearch();
                      }}
                      className="text-xs font-bold text-[#f43f5e] hover:text-[#e11d48] cursor-pointer whitespace-nowrap"
                    >
                      Open map search
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

        </div>
      </div>
    </div>
  );
};
