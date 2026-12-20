import React, { useState, useEffect, useRef, useMemo, useCallback, startTransition, Suspense } from 'react';
import { flushSync } from 'react-dom';
import { Routes, Route, useNavigate, useLocation, useNavigationType, Navigate } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { Product, CartItem, KolkataArea, SavedAddress, Order, WiringServiceBooking, UserProfile } from './types';
import { KOLKATA_AREAS, getKolkataAreaByPincode, isKolkataServiceable } from './data/kolkataAreas';
import {
  checkLocationPermissionStatus,
  decideStartupLocationAction,
  getResilientCurrentPosition,
  isLocationPromptSuppressedRoute,
  resolveAreaFromCoordinates,
  reverseGeocodeWithFallback
} from './utils/geolocationHelper';
import { Header } from './components/Header';
import { HomePage } from './components/HomePage';
import { FloatingBottomNav } from './components/FloatingBottomNav';
import { FloatingLiveOrderButton, isProfileOrSubpage } from './components/orders/FloatingLiveOrderButton';
import { SEOHead } from './components/SEOHead';
import { HomePageRouteSkeleton, CatalogRouteSkeleton } from './components/PageSkeletons';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { registerRoutePrefetchers, scheduleIdlePrefetch } from './utils/routePrefetch';
import { shouldRedirectGuestMenuToProfile } from './utils/guestMenuPolicy';
import { hasMoreProductsReturnAnchor } from './utils/productDetailReturnScroll';
import { durableRemoveItem } from './lib/durableStorage';
import { NATIVE_PENDING_PHONE_OTP_STORAGE_KEY } from './utils/nativePhoneOtpResilience';
import { clearNativePendingPhoneVerification } from './utils/otpAutofill';

const loadLoginPage = () => import('./components/LoginPage').then((m) => ({ default: m.LoginPage }));
const loadProfileView = () => import('./components/ProfileView').then((m) => ({ default: m.ProfileView }));
const loadGuestMenuView = () => import('./components/GuestMenuView').then((m) => ({ default: m.GuestMenuView }));
const loadCartView = () => import('./components/CartView').then((m) => ({ default: m.CartView }));
const loadOrderHistoryView = () => import('./components/OrderHistoryView').then((m) => ({ default: m.OrderHistoryView }));
const loadElectricalListingPage = () => import('./components/electrical/ElectricalListingPage').then((m) => ({ default: m.ElectricalListingPage }));
const loadProductDetailPage = () => import('./components/electrical/ProductDetailPage').then((m) => ({ default: m.ProductDetailPage }));
const loadConstructionPage = () => import('./components/ConstructionPage').then((m) => ({ default: m.ConstructionPage }));
const loadTechniciansPage = () => import('./components/technicians/TechniciansPage').then((m) => ({ default: m.TechniciansPage }));

registerRoutePrefetchers({
  electrical: loadElectricalListingPage,
  construction: loadConstructionPage,
  technicians: loadTechniciansPage,
  cart: loadCartView,
  profile: loadProfileView,
  menu: loadGuestMenuView,
  product: loadProductDetailPage,
  orders: loadOrderHistoryView,
  login: loadLoginPage
});

const LocationModal = lazyWithRetry(() => import('./components/LocationModal').then((m) => ({ default: m.LocationModal })));
const LoginPage = lazyWithRetry(loadLoginPage);
const PersonalInfoPage = lazyWithRetry(() => import('./components/PersonalInfoPage').then((m) => ({ default: m.PersonalInfoPage })));
const ProfileView = lazyWithRetry(loadProfileView);
const GuestMenuView = lazyWithRetry(loadGuestMenuView);
const ProductDetailModal = lazyWithRetry(() => import('./components/ProductDetailModal').then((m) => ({ default: m.ProductDetailModal })));
const CartView = lazyWithRetry(loadCartView);
const MapsGroundingAssistant = lazyWithRetry(() => import('./components/MapsGroundingAssistant').then((m) => ({ default: m.MapsGroundingAssistant })));
const OrderHistoryView = lazyWithRetry(loadOrderHistoryView);
const LegalView = lazyWithRetry(() => import('./components/LegalViews').then((m) => ({ default: m.LegalView })));
const ResetPassword = lazyWithRetry(() => import('./components/ResetPassword').then((m) => ({ default: m.ResetPassword })));
const ElectricalListingPage = lazyWithRetry(loadElectricalListingPage);
const ProductDetailPage = lazyWithRetry(loadProductDetailPage);
const ConstructionPage = lazyWithRetry(loadConstructionPage);
const TechniciansPage = lazyWithRetry(loadTechniciansPage);
const TechnicianDetailPage = lazyWithRetry(() => import('./components/technicians/TechnicianDetailPage').then((m) => ({ default: m.TechnicianDetailPage })));
const InstallAppModal = lazyWithRetry(() => import('./components/InstallAppModal').then((m) => ({ default: m.InstallAppModal })));
import { DeviceLocationPromptModal } from './components/DeviceLocationPromptModal';
const AddProductModal = lazyWithRetry(() => import('./components/AddProductModal').then((m) => ({ default: m.AddProductModal })));
const LiveOrderDetailsModal = lazyWithRetry(() => import('./components/orders/LiveOrderDetailsModal').then((m) => ({ default: m.LiveOrderDetailsModal })));
const LiveOrderPage = lazyWithRetry(() => import('./components/orders/LiveOrderPage').then((m) => ({ default: m.LiveOrderPage })));
const AccountDeletionPage = lazyWithRetry(() => import('./components/AccountDeletionPage').then((m) => ({ default: m.AccountDeletionPage })));
const HowToUseAppPage = lazyWithRetry(() => import('./components/HowToUseAppPage').then((m) => ({ default: m.HowToUseAppPage })));
const SitemapPage = lazyWithRetry(() => import('./components/SitemapPage').then((m) => ({ default: m.SitemapPage })));
const SmartRunAppPage = lazyWithRetry(() => import('./components/SmartRunAppPage').then((m) => ({ default: m.SmartRunAppPage })));
const DeliveryAreasPage = lazyWithRetry(() => import('./components/DeliveryAreasPage').then((m) => ({ default: m.DeliveryAreasPage })));
const ContactSupportPage = lazyWithRetry(() => import('./components/ContactSupportPage').then((m) => ({ default: m.ContactSupportPage })));
const AdminAuditLogsPage = lazyWithRetry(() => import('./components/AdminAuditLogsPage').then((m) => ({ default: m.AdminAuditLogsPage })));
const NotFoundPage = lazyWithRetry(() => import('./components/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));

import { supabase } from './lib/supabaseClient';
import {
  trackPageView,
  trackAddToCart as trackGAAddToCart,
  trackRemoveFromCart as trackGARemoveFromCart,
  trackProductView,
  initShareReferralTracker
} from './utils/analytics';
import { hapticLight, hapticMedium, hapticWarning } from './utils/haptics';
import {
  fetchCartItemsFromSupabase,
  syncCartItemToSupabase,
  removeCartItemFromSupabase,
  clearCartInSupabase,
  getLocalCartItems,
  saveLocalCartItems
} from './services/cartService';
import {
  getSavedUserProfile,
  subscribeToOrders,
  subscribeToAddresses,
  ACTIVE_SAVED_ADDRESS_KEY,
  getActiveAddressStorageKey,
  onAuthStateChange,
  getInitialAuthSession,
  fetchProductsFromSupabase,
  fetchUserProfileFromSupabase,
  cleanPhoneAutofill,
  fetchUserOrders,
  retryPendingSync,
  subscribeToUserProfile,
  safeGetItem,
  safeSetItem,
  getUserScopeKeyFromUser,
  setActiveUserScope,
  getStoredAddresses,
  signOutUser,
  clearUserProfile,
  isUserLoggingOut,
  USER_PROFILE_STORAGE_KEY
} from './services/supabaseService';
import { sendLoginNotificationEmail } from './services/securityNotificationService';
import { useVersionCheck } from './hooks/useVersionCheck';
import { NativeAppUpdateBanner } from './components/NativeAppUpdateBanner';
import { useEdgeSwipeBack } from './hooks/useEdgeSwipeBack';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { Browser } from '@capacitor/browser';
import { initPushNotifications, syncStoredPushTokenToSupabase } from './services/pushNotificationService';
import { showToast } from './utils/toast';
import { sanitizeCustomerName } from './utils/nameHelper';
import { isNativePhoneApp } from './utils/platformDetection';
import { fetchServerCurrentUser, syncServerSession, serverLogout, clearServerAuthToken } from './services/serverAuthService';
import { attachSafeAreaListeners, syncSafeAreaCssVariables } from './utils/safeArea';
import { navigateBackSafely, recordAppRouteVisit } from './utils/navigationHistory';
import { buildLoginRedirectUrl } from './utils/guestAccessPolicy';
import { SESSION_EXPIRED_EVENT, shouldRedirectToLoginOnRefreshFailure } from './utils/phoneSessionSecurity';
import { mergeStableUserProfile, normalizeStablePhone } from './utils/profileStability';

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();

  // Hide native splash screen, sync single-source safe-area CSS variables & configure edge-to-edge status bar
  useEffect(() => {
    const isNative = Capacitor.isNativePlatform() || isNativePhoneApp();
    syncSafeAreaCssVariables();
    const detachSafeArea = attachSafeAreaListeners();

    if (isNative) {
      SplashScreen.hide().catch(() => {});
    }

    return () => {
      detachSafeArea();
    };
  }, []);

  // Silent Background Version Check & Cache Invalidation (no popups, no blinking reloads)
  useVersionCheck({
    intervalMs: 60000,
    onMismatch: () => {
      // Silently refresh products from Supabase in the background
      fetchProductsFromSupabase()
        .then((freshProducts) => {
          if (freshProducts && freshProducts.length > 0) {
            setProducts(freshProducts);
          }
        })
        .catch(() => {});
    }
  });

  // State Management (Only real data fetched from Supabase)
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [products, setProducts] = useState<Product[]>([]);
  const [currentArea, setCurrentArea] = useState<KolkataArea>(() => {
    try {
      const storedArea = safeGetItem('smartrun_selected_area');
      if (storedArea) {
        const parsed = JSON.parse(storedArea);
        if (parsed && parsed.pincode) return parsed;
      }
      const storedAddr = safeGetItem(getActiveAddressStorageKey()) || safeGetItem(ACTIVE_SAVED_ADDRESS_KEY);
      if (storedAddr) {
        const parsed = JSON.parse(storedAddr);
        if (parsed?.area && parsed.area.pincode) return parsed.area;
      }
    } catch (e) {
      console.error(e);
    }
    return KOLKATA_AREAS[0];
  });
  const [activeSavedAddress, setActiveSavedAddress] = useState<SavedAddress | null>(() => {
    try {
      const stored = safeGetItem(getActiveAddressStorageKey());
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (e) {
      console.error(e);
    }
    return null;
  });

  const [isLocationFetching, setIsLocationFetching] = useState(false);
  const hasHandledStartupLocationRef = useRef(false);

  // Startup location permission check:
  // - Never triggers Android/browser OS location permission automatically on launch.
  // - If location permission is NOT granted, shows DeviceLocationPromptModal (with Saved Addresses if logged in).
  // - Android/browser permission dialog is ONLY triggered when user taps "Enable" inside the modal.
  // - If permission is already granted and no saved address is pinned, silently fetches current location.
  useEffect(() => {
    if (hasHandledStartupLocationRef.current) return;
    if (isLocationPromptSuppressedRoute(location.pathname)) return;

    let isCancelled = false;

    const runStartupLocationCheck = async () => {
      if (isCancelled || hasHandledStartupLocationRef.current) return;

      let isPromptDismissedInSession = false;
      try {
        isPromptDismissedInSession =
          sessionStorage.getItem('smartrun_location_prompt_dismissed') === 'true';
      } catch {}

      let hasActiveSavedAddress = false;
      const storedAddr =
        safeGetItem(getActiveAddressStorageKey()) || safeGetItem(ACTIVE_SAVED_ADDRESS_KEY);
      if (storedAddr) {
        try {
          const parsed = JSON.parse(storedAddr);
          if (parsed && (parsed.houseFlat || parsed.houseName || parsed.buildingRoad || parsed.id)) {
            hasActiveSavedAddress = true;
          }
        } catch {}
      }

      // Strictly read-only permission check (never triggers OS permission popup)
      const permissionStatus = await checkLocationPermissionStatus();
      if (isCancelled || hasHandledStartupLocationRef.current) return;
      hasHandledStartupLocationRef.current = true;

      const action = decideStartupLocationAction({
        permissionStatus,
        isPromptDismissedInSession,
        hasActiveSavedAddress,
        isSuppressedRoute: isLocationPromptSuppressedRoute(location.pathname)
      });

      if (action === 'show_prompt') {
        setIsDeviceLocationPromptOpen(true);
        return;
      }

      if (action !== 'fetch_current') {
        return;
      }

      try {
        setIsLocationFetching(true);

        // Safe here: permissionStatus === 'granted' was already confirmed above
        const coords = await getResilientCurrentPosition();
        if (isCancelled) return;

        // Dynamically load map reverse-geocoder only when coordinates resolve
        let street = '';
        let pincode = '';
        try {
          const { mapManager } = await import('./services/maps');
          const revRes = await mapManager.reverseGeocode(coords);
          street = revRes.street || revRes.formattedAddress || '';
          pincode = revRes.pincode && /^\d{6}$/.test(revRes.pincode) ? revRes.pincode : '';
        } catch {
          const fallback = await reverseGeocodeWithFallback(coords.lat, coords.lng);
          street = fallback.street;
          pincode = fallback.pincode || '';
        }

        if (isCancelled) return;

        const detectedArea = resolveAreaFromCoordinates(coords.lat, coords.lng, street, pincode);

        setCurrentArea(detectedArea);
        safeSetItem('smartrun_selected_area', JSON.stringify(detectedArea));
        if (detectedArea.pincode) {
          safeSetItem('smartrun_user_pincode', detectedArea.pincode);
        }
      } catch (err: any) {
        console.debug('[App Location Fetch Notice]:', err?.message || err);
      } finally {
        if (!isCancelled) {
          setIsLocationFetching(false);
        }
      }
    };

    const timer = setTimeout(runStartupLocationCheck, 450);
    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [location.pathname]);

  const getActiveTabFromLocation = (): 'home' | 'catalog' | 'orders' | 'profile' | 'cart' | 'privacy' | 'terms' | 'electrical' | 'construction' | 'technicians' => {
    const path = location.pathname.toLowerCase();
    if (path.startsWith('/live-order')) return 'orders';
    if (path.startsWith('/electrical')) return 'electrical';
    if (path.startsWith('/construction')) return 'construction';
    if (path.startsWith('/technician')) return 'technicians';
    if (path === '/privacy' || path === '/privacy-policy') return 'privacy';
    if (path === '/terms' || path === '/terms-of-service') return 'terms';
    if (path === '/orders') return 'orders';
    if (path === '/profile') return 'profile';
    if (path === '/cart') return 'cart';
    return 'home';
  };

  const activeTab = getActiveTabFromLocation();
  const [activeCategory, setActiveCategory] = useState<string>(() => {
    if (location.pathname.startsWith('/electrical')) return 'electrical';
    if (location.pathname.startsWith('/construction')) return 'construction';
    return 'all';
  });
  const [searchQuery, setSearchQuery] = useState('');

  // Synchronize search query with URL query parameter ?q=
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const q = params.get('q');
    if (q !== null) {
      setSearchQuery(q);
    } else if (location.pathname === '/' || location.pathname === '/home') {
      setSearchQuery('');
    }
  }, [location.pathname, location.search]);

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    if (!query) {
      const params = new URLSearchParams(location.search);
      if (params.has('q')) {
        params.delete('q');
        const nextQuery = params.toString();
        navigate(`${location.pathname}${nextQuery ? `?${nextQuery}` : ''}`, { replace: true });
      }
    }
  };
  
  // Cart State - Local Storage Backed for zero loss
  const [cartItems, setCartItems] = useState<CartItem[]>(() => getLocalCartItems());
  const isInitialCartSync = useRef(true);

  // Sync cart state to localStorage whenever cartItems changes
  useEffect(() => {
    if (isInitialCartSync.current) {
      isInitialCartSync.current = false;
      return;
    }
    saveLocalCartItems(cartItems);
  }, [cartItems]);

  // Listen for cross-tab storage updates
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key && e.key.includes('cart')) {
        setCartItems(getLocalCartItems());
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Modals & Panels
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [isDeviceLocationPromptOpen, setIsDeviceLocationPromptOpen] = useState(false);
  const [addressToEdit, setAddressToEdit] = useState<SavedAddress | null>(null);
  const [isAiAssistantOpen, setIsAiAssistantOpen] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);
  const [selectedProductQuickView, setSelectedProductQuickView] = useState<Product | null>(null);
  const [isLiveOrderModalOpen, setIsLiveOrderModalOpen] = useState(false);

  // Listen for open-add-product global custom event
  useEffect(() => {
    const handleOpenAddProduct = () => setIsAddProductOpen(true);
    window.addEventListener('open-add-product', handleOpenAddProduct);
    return () => window.removeEventListener('open-add-product', handleOpenAddProduct);
  }, []);
  const [orders, setOrders] = useState<Order[]>([]);

  // Current active live order (must NOT be delivered, cancelled, or failed)
  const activeLiveOrder = useMemo(() => {
    if (!orders || orders.length === 0) return null;
    const activeList = orders.filter(
      (o) => o.status !== 'delivered' && o.status !== 'cancelled' && o.status !== 'failed'
    );
    if (activeList.length === 0) return null;
    return [...activeList].sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    )[0];
  }, [orders]);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>(() => {
    const savedProf = getSavedUserProfile();
    if (!savedProf?.id) return [];
    const bootScope = `uid_${savedProf.id}`;
    setActiveUserScope(bootScope);
    return getStoredAddresses(bootScope);
  });

  // User Profile
  const [userProfile, setUserProfile] = useState<UserProfile | null>(() => getSavedUserProfile());
  const [userPhone, setUserPhone] = useState<string | null>(() => getSavedUserProfile()?.phone || null);
  const [userName, setUserName] = useState<string>(() => getSavedUserProfile()?.name || '');
  const [isLoggingOut, setIsLoggingOut] = useState<boolean>(false);

  const activeUserIdRef = useRef<string | null>(getSavedUserProfile()?.id || null);
  const isLoggingOutRef = useRef<boolean>(false);
  const subscribedUserIdRef = useRef<string | null>(null);
  const lastProfileFocusSyncAtRef = useRef<number>(0);

  const isAuthenticated = Boolean(!isLoggingOut && !isLoggingOutRef.current && activeUserIdRef.current && userProfile?.id);
  const unsubscribeOrdersRef = useRef<(() => void) | null>(null);
  const unsubscribeAddressesRef = useRef<(() => void) | null>(null);
  const unsubscribeProfileRef = useRef<(() => void) | null>(null);

  // Initialize stored user profile, auth listener, live orders & saved addresses
  useEffect(() => {
    const setupUserSubscriptions = (userId?: string) => {
      // Avoid tearing down and recreating active subscriptions for the exact same user
      if (userId && subscribedUserIdRef.current === userId && unsubscribeProfileRef.current) {
        return;
      }

      if (unsubscribeOrdersRef.current) {
        unsubscribeOrdersRef.current();
        unsubscribeOrdersRef.current = null;
      }
      if (unsubscribeAddressesRef.current) {
        unsubscribeAddressesRef.current();
        unsubscribeAddressesRef.current = null;
      }
      if (unsubscribeProfileRef.current) {
        unsubscribeProfileRef.current();
        unsubscribeProfileRef.current = null;
      }

      // For guests or logged out users, cancel realtime listeners and load local cart
      if (!userId) {
        subscribedUserIdRef.current = null;
        setCartItems(getLocalCartItems());
        return;
      }

      subscribedUserIdRef.current = userId;

      unsubscribeOrdersRef.current = subscribeToOrders((allOrders) => {
        setOrders(allOrders);
      });

      unsubscribeAddressesRef.current = subscribeToAddresses((allAddrs) => {
        setSavedAddresses(allAddrs);
      });

      if (userId) {
        activeUserIdRef.current = userId;
        unsubscribeProfileRef.current = subscribeToUserProfile(userId, (freshData) => {
          if (isLoggingOutRef.current || isUserLoggingOut() || !activeUserIdRef.current) return;
          setUserProfile((prev) => {
            if (isLoggingOutRef.current || isUserLoggingOut() || !activeUserIdRef.current) return null;
            return mergeStableUserProfile(prev, {
              ...freshData,
              id: userId,
              phone: freshData.phone !== undefined ? cleanPhoneAutofill(freshData.phone) : undefined
            });
          });
          if (freshData.phone) {
            const nextPhone = normalizeStablePhone(cleanPhoneAutofill(freshData.phone));
            if (nextPhone) {
              setUserPhone((prev) => (prev === nextPhone ? prev : nextPhone));
            }
          }
          if (freshData.name && freshData.name.trim()) {
            const nextName = freshData.name.trim();
            setUserName((prev) => (prev === nextName ? prev : nextName));
          }
        });
      }

      fetchCartItemsFromSupabase()
        .then((dbCart) => {
          if (dbCart !== null) {
            setCartItems(dbCart);
          }
        })
        .catch(console.warn);
    };

    // Fast sync when user returns to the tab or focuses the app
    const syncProfileOnFocus = () => {
      if (isLoggingOutRef.current || isUserLoggingOut() || !activeUserIdRef.current) return;
      const targetUid = activeUserIdRef.current;
      if (targetUid && document.visibilityState === 'visible') {
        const nowMs = Date.now();
        if (nowMs - lastProfileFocusSyncAtRef.current < 5000) {
          return;
        }
        lastProfileFocusSyncAtRef.current = nowMs;

        fetchUserProfileFromSupabase(targetUid).then((cloudProf) => {
          if (isLoggingOutRef.current || isUserLoggingOut() || !activeUserIdRef.current || activeUserIdRef.current !== targetUid) return;
          if (cloudProf) {
            setUserProfile((prev) => {
              if (isLoggingOutRef.current || isUserLoggingOut() || !activeUserIdRef.current) return null;
              return mergeStableUserProfile(prev, {
                ...cloudProf,
                id: targetUid,
                phone: cloudProf.phone ? cleanPhoneAutofill(cloudProf.phone) : undefined
              });
            });
            if (cloudProf.phone) {
              const nextPhone = normalizeStablePhone(cleanPhoneAutofill(cloudProf.phone));
              if (nextPhone) setUserPhone((prev) => (prev === nextPhone ? prev : nextPhone));
            }
            if (cloudProf.name) {
              setUserName((prev) => (prev === cloudProf.name ? prev : cloudProf.name));
            }
          }
        }).catch(() => {});

        // Proactively refresh Supabase session if token is nearing expiration
        supabase.auth.getSession().then(({ data }) => {
          if (data?.session) {
            const now = Math.floor(Date.now() / 1000);
            const exp = data.session.expires_at || 0;
            if (exp > 0 && exp <= now + 120) {
              supabase.auth.refreshSession().then((res) => {
                if (
                  !res.data?.session &&
                  exp <= now &&
                  shouldRedirectToLoginOnRefreshFailure({
                    hadSavedSession: true,
                    isLoggingOut: isLoggingOutRef.current || isUserLoggingOut(),
                    error: res.error || new Error('Session expired')
                  })
                ) {
                  handleExpiredSessionRedirect();
                }
              }).catch(() => {});
            }
          }
        }).catch(() => {});
      }
    };

    const handleExpiredSessionRedirect = () => {
      if (isLoggingOutRef.current || isUserLoggingOut()) return;
      clearUserProfile();
      clearServerAuthToken();
      activeUserIdRef.current = null;
      setActiveUserScope(null);
      setUserProfile(null);
      setUserPhone(null);
      setUserName('');
      setOrders([]);
      setSavedAddresses([]);
      setCartItems(getLocalCartItems());
      setupUserSubscriptions();
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
        navigate('/login', { replace: true });
      }
    };

    document.addEventListener('visibilitychange', syncProfileOnFocus);
    window.addEventListener('focus', syncProfileOnFocus);
    window.addEventListener(SESSION_EXPIRED_EVENT, handleExpiredSessionRedirect);

    // Fast path: If there is no stored session and no oauth tokens in URL, unlock loading immediately (zero delay)
    const hasStoredAuth =
      typeof window !== 'undefined' &&
      (Boolean(safeGetItem('giriraj_supabase_auth_session')) ||
       Boolean(safeGetItem('smartrun_user_profile')) ||
       Boolean(safeGetItem('giriraj_active_user_scope')));
    const hasUrlAuth =
      typeof window !== 'undefined' &&
      (window.location.hash.includes('access_token') ||
       window.location.search.includes('code=') ||
       window.location.search.includes('target=app'));

    if (!hasStoredAuth && !hasUrlAuth) {
      setIsAuthLoading(false);
    }

    // Safety watchdog: Guarantee loading screen never hangs more than 1.5 seconds under slow network/offline conditions
    const loadingWatchdogTimer = setTimeout(() => {
      setIsAuthLoading(false);
    }, 1500);

    // Initial session check
    getInitialAuthSession().then(({ session, user, sessionExpired }) => {
      if (isLoggingOutRef.current || isUserLoggingOut()) return;
      if (user) {
        const userMeta = user.user_metadata || {};
        const effectiveUserId = userMeta.master_user_id || userMeta.linked_user_id || user.id;
        activeUserIdRef.current = effectiveUserId;
        const scope = effectiveUserId ? `uid_${effectiveUserId}` : getUserScopeKeyFromUser(user);
        if (scope) {
          setActiveUserScope(scope);
        }
        const isInternalPhoneUser =
          Boolean(user.email?.includes('@girirajpower.internal')) ||
          (!user.email && Boolean(user.phone));

        const isUserAdmin = user.app_metadata?.role === 'admin';

        const local = getSavedUserProfile(scope || undefined);
        const localBelongsToUser =
          Boolean(local) &&
          ((local?.id && (local.id === user.id || local.id === effectiveUserId)) ||
           (local?.email && user.email && local.email.toLowerCase() === user.email.toLowerCase()));
        const validLocal = localBelongsToUser ? local : null;

        let rawPhone = user.phone || userMeta.phone || userMeta.contact_number || validLocal?.phone || '';
        let phone = cleanPhoneAutofill(rawPhone);
        if (!isUserAdmin && (phone === '8777400280' || phone.endsWith('8777400280'))) {
          phone = '';
        }

        let name =
          sanitizeCustomerName(userMeta.full_name) ||
          sanitizeCustomerName(userMeta.name) ||
          sanitizeCustomerName(validLocal?.name) ||
          (user.email && !user.email.includes('@girirajpower.internal')
            ? user.email.split('@')[0]
            : 'Customer');

        const metaRealEmail = userMeta.real_email && !userMeta.real_email.includes('@girirajpower.internal') ? userMeta.real_email : '';
        const rawEmail = isInternalPhoneUser ? (metaRealEmail || validLocal?.email || '') : (user.email || validLocal?.email || '');
        const email = rawEmail.includes('@girirajpower.internal') ? '' : rawEmail;
        let photoURL = userMeta.avatar_url || userMeta.picture || validLocal?.photoURL || undefined;
        const dob = userMeta.dob || userMeta.birth_date || userMeta.date_of_birth || validLocal?.dob || '';
        const prof: UserProfile = {
          id: effectiveUserId,
          phone,
          name,
          email,
          emailVerified: isInternalPhoneUser ? Boolean(email) : (!!user.email_confirmed_at || !!user.confirmed_at || validLocal?.emailVerified || Boolean(email)),
          photoURL,
          dob,
          walletBalance: validLocal?.walletBalance || 0,
          refundBalance: validLocal?.refundBalance || 0,
          cashbackBalance: validLocal?.cashbackBalance || 0
        };
        setUserProfile((prev) => mergeStableUserProfile(prev, prof));
        fetchUserProfileFromSupabase(effectiveUserId)
          .then((cloudProf) => {
            if (cloudProf && !isLoggingOutRef.current && !isUserLoggingOut() && activeUserIdRef.current === effectiveUserId) {
              let mergedPhone = cleanPhoneAutofill(cloudProf.phone || prof.phone);
              if (!isUserAdmin && (mergedPhone === '8777400280' || mergedPhone.endsWith('8777400280'))) {
                mergedPhone = '';
              }
              let mergedName = sanitizeCustomerName(cloudProf.name) || sanitizeCustomerName(prof.name) || 'Customer';
              let mergedPhoto = (!isUserAdmin && (userMeta.avatar_url || userMeta.picture)) ? (userMeta.avatar_url || userMeta.picture) : (cloudProf.photoURL || prof.photoURL);

              const cloudEmailClean =
                cloudProf.email && !cloudProf.email.includes('@girirajpower.internal') ? cloudProf.email : '';
              const resolvedEmail = cloudEmailClean || prof.email || metaRealEmail || '';
              const merged: UserProfile = {
                ...prof,
                ...cloudProf,
                id: effectiveUserId,
                name: mergedName,
                phone: mergedPhone,
                email: resolvedEmail,
                emailVerified: Boolean(resolvedEmail),
                dob: cloudProf.dob || prof.dob,
                photoURL: mergedPhoto,
                walletBalance: cloudProf.walletBalance ?? prof.walletBalance,
                refundBalance: cloudProf.refundBalance ?? prof.refundBalance,
                cashbackBalance: cloudProf.cashbackBalance ?? prof.cashbackBalance,
              };
              setUserProfile((prev) => mergeStableUserProfile(prev, merged));
              const persisted = mergeStableUserProfile(validLocal, merged);
              safeSetItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(persisted));
              if (scope) {
                safeSetItem(`giriraj_profile_${scope}`, JSON.stringify(persisted));
              }
              if (persisted.phone) {
                const stablePhone = normalizeStablePhone(persisted.phone);
                setUserPhone((prev) => (prev === stablePhone ? prev : stablePhone));
              }
              if (persisted.name) {
                setUserName((prev) => (prev === persisted.name ? prev : persisted.name));
              }
            }
          })
          .catch((err) => {
            console.debug('[Supabase] Background profile fetch skipped/failed:', err);
          });
        if (phone) {
          const initialPhone = normalizeStablePhone(cleanPhoneAutofill(phone));
          setUserPhone((prev) => (prev === initialPhone ? prev : initialPhone));
        }
        setUserName((prev) => (prev === name ? prev : name));
        setupUserSubscriptions(effectiveUserId);
        syncStoredPushTokenToSupabase(effectiveUserId || user.id);
      } else if (sessionExpired) {
        handleExpiredSessionRedirect();
      } else {
        if (!isLoggingOutRef.current && !isUserLoggingOut()) {
          const saved = getSavedUserProfile();
          if (saved?.id) {
            const savedUid = saved.id;
            activeUserIdRef.current = savedUid;
            const scope = `uid_${savedUid}`;
            setActiveUserScope(scope);
            setUserProfile((prev) => mergeStableUserProfile(prev, saved));
            if (saved.phone) {
              const savedPhone = normalizeStablePhone(cleanPhoneAutofill(saved.phone));
              setUserPhone((prev) => (prev === savedPhone ? prev : savedPhone));
            }
            if (saved.name) setUserName((prev) => (prev === saved.name ? prev : saved.name));
            setupUserSubscriptions(savedUid);
            return;
          }
        }
        // ONLY clear user session if user explicitly initiated sign out
        if (isLoggingOutRef.current || isUserLoggingOut()) {
          activeUserIdRef.current = null;
          setActiveUserScope(null);
          setUserProfile(null);
          setUserPhone(null);
          setUserName('');
          setOrders([]);
          setSavedAddresses([]);
          setupUserSubscriptions();
        }
      }
    }).finally(() => {
      setIsAuthLoading(false);
      // Clean up OAuth tokens from URL if returning from Supabase redirect
      if (typeof window !== 'undefined' && (window.location.hash.includes('access_token') || window.location.search.includes('code='))) {
        try {
          window.history.replaceState({}, document.title, window.location.pathname);
        } catch {
          // ignore
        }
      }
    });

    const unsubAuth = onAuthStateChange((event, session, user) => {
      if (isLoggingOutRef.current || isUserLoggingOut()) {
        activeUserIdRef.current = null;
        setActiveUserScope(null);
        setUserProfile(null);
        setUserPhone(null);
        setUserName('');
        setOrders([]);
        setSavedAddresses([]);
        setCartItems(getLocalCartItems());
        setupUserSubscriptions();
        return;
      }
      if (event === 'SIGNED_OUT' || !user) {
        if (!isLoggingOutRef.current && !isUserLoggingOut()) {
          const saved = getSavedUserProfile();
          if (saved?.id) {
            activeUserIdRef.current = saved.id;
            if (!userProfile) {
              setUserProfile(saved);
              if (saved.phone) setUserPhone(cleanPhoneAutofill(saved.phone));
              if (saved.name) setUserName(saved.name);
            }
            return;
          }
          if (activeUserIdRef.current) {
            console.info('[Auth Listener] Preserving active in-memory user session during event:', event);
            return;
          }
        }
        // ONLY log out if user explicitly clicked Sign Out
        if (isLoggingOutRef.current || isUserLoggingOut()) {
          activeUserIdRef.current = null;
          setActiveUserScope(null);
          setUserProfile(null);
          setUserPhone(null);
          setUserName('');
          setOrders([]);
          setSavedAddresses([]);
          setCartItems(getLocalCartItems());
          setupUserSubscriptions();
        }
        return;
      }
      if (user) {
        const userMeta = user.user_metadata || {};
        const effectiveUserId = userMeta.master_user_id || userMeta.linked_user_id || user.id;
        activeUserIdRef.current = effectiveUserId;
        const scope = effectiveUserId ? `uid_${effectiveUserId}` : getUserScopeKeyFromUser(user);
        if (scope) {
          setActiveUserScope(scope);
        }
        const isInternalPhoneUser =
          Boolean(user.email?.includes('@girirajpower.internal')) ||
          (!user.email && Boolean(user.phone));

        const isUserAdmin = user.app_metadata?.role === 'admin';

        const local = getSavedUserProfile(scope || undefined);
        const localBelongsToUser =
          Boolean(local) &&
          ((local?.id && (local.id === user.id || local.id === effectiveUserId)) ||
           (local?.email && user.email && local.email.toLowerCase() === user.email.toLowerCase()));
        const validLocal = localBelongsToUser ? local : null;

        let rawPhone = user.phone || userMeta.phone || userMeta.contact_number || validLocal?.phone || '';
        let phone = cleanPhoneAutofill(rawPhone);
        if (!isUserAdmin && (phone === '8777400280' || phone.endsWith('8777400280'))) {
          phone = '';
        }

        let name =
          sanitizeCustomerName(userMeta.full_name) ||
          sanitizeCustomerName(userMeta.name) ||
          sanitizeCustomerName(validLocal?.name) ||
          (user.email && !user.email.includes('@girirajpower.internal')
            ? user.email.split('@')[0]
            : 'Customer');

        const metaRealEmail = userMeta.real_email && !userMeta.real_email.includes('@girirajpower.internal') ? userMeta.real_email : '';
        const rawEmail = isInternalPhoneUser ? (metaRealEmail || validLocal?.email || '') : (user.email || validLocal?.email || '');
        const email = rawEmail.includes('@girirajpower.internal') ? '' : rawEmail;
        let photoURL = userMeta.avatar_url || userMeta.picture || validLocal?.photoURL || undefined;
        const dob = userMeta.dob || userMeta.birth_date || userMeta.date_of_birth || validLocal?.dob || '';
        const prof: UserProfile = {
          id: effectiveUserId,
          phone,
          name,
          email,
          emailVerified: isInternalPhoneUser ? Boolean(email) : (!!user.email_confirmed_at || !!user.confirmed_at || validLocal?.emailVerified || Boolean(email)),
          photoURL,
          dob,
          walletBalance: validLocal?.walletBalance || 0,
          refundBalance: validLocal?.refundBalance || 0,
          cashbackBalance: validLocal?.cashbackBalance || 0
        };
        setUserProfile((prev) => mergeStableUserProfile(prev, prof));

        // Skip redundant cloud re-fetch & subscription teardown on routine token refresh for the same active user
        const isSameUserTokenRefresh =
          event === 'TOKEN_REFRESHED' && activeUserIdRef.current === effectiveUserId && subscribedUserIdRef.current === effectiveUserId;

        if (!isSameUserTokenRefresh) {
          fetchUserProfileFromSupabase(effectiveUserId)
            .then((cloudProf) => {
              if (cloudProf && !isLoggingOutRef.current && !isUserLoggingOut() && activeUserIdRef.current === effectiveUserId) {
                let mergedPhone = cleanPhoneAutofill(cloudProf.phone || prof.phone);
                if (!isUserAdmin && (mergedPhone === '8777400280' || mergedPhone.endsWith('8777400280'))) {
                  mergedPhone = '';
                }
                let mergedName = sanitizeCustomerName(cloudProf.name) || sanitizeCustomerName(prof.name) || 'Customer';
                let mergedPhoto = (!isUserAdmin && (userMeta.avatar_url || userMeta.picture)) ? (userMeta.avatar_url || userMeta.picture) : (cloudProf.photoURL || prof.photoURL);

                const cloudEmailClean =
                  cloudProf.email && !cloudProf.email.includes('@girirajpower.internal') ? cloudProf.email : '';
                const resolvedEmail = cloudEmailClean || prof.email || metaRealEmail || '';
                const merged: UserProfile = {
                  ...prof,
                  ...cloudProf,
                  id: effectiveUserId,
                  name: mergedName,
                  phone: mergedPhone,
                  email: resolvedEmail,
                  emailVerified: Boolean(resolvedEmail),
                  dob: cloudProf.dob || prof.dob,
                  photoURL: mergedPhoto,
                  walletBalance: cloudProf.walletBalance ?? prof.walletBalance,
                  refundBalance: cloudProf.refundBalance ?? prof.refundBalance,
                  cashbackBalance: cloudProf.cashbackBalance ?? prof.cashbackBalance,
                };
                setUserProfile((prev) => mergeStableUserProfile(prev, merged));
                const persisted = mergeStableUserProfile(validLocal, merged);
                safeSetItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(persisted));
                if (scope) {
                  safeSetItem(`giriraj_profile_${scope}`, JSON.stringify(persisted));
                }
                if (persisted.phone) {
                  const stablePhone = normalizeStablePhone(persisted.phone);
                  setUserPhone((prev) => (prev === stablePhone ? prev : stablePhone));
                }
                if (persisted.name) {
                  setUserName((prev) => (prev === persisted.name ? prev : persisted.name));
                }
              }
            })
            .catch((err) => {
              console.debug('[Supabase] Background profile fetch skipped/failed:', err);
            });
        }
        if (phone) {
          const stablePhone = normalizeStablePhone(cleanPhoneAutofill(phone));
          setUserPhone((prev) => (prev === stablePhone ? prev : stablePhone));
        }
        setUserName((prev) => (prev === name ? prev : name));
        setupUserSubscriptions(effectiveUserId);
        if (!isSameUserTokenRefresh) {
          syncStoredPushTokenToSupabase(effectiveUserId || user.id);
        }

        // Real-time security email notification on sign in for existing accounts
        if (event === 'SIGNED_IN' && email) {
          const wasNewReg = sessionStorage.getItem('smartrun_just_registered') === 'true';
          if (!wasNewReg) {
            const loginMethod = user.app_metadata?.provider === 'google'
              ? 'Google Account (One-Tap / OAuth)'
              : 'Email & Password / Session';
            sendLoginNotificationEmail({
              email,
              name,
              phone: phone || undefined,
              accountId: email,
              userId: user.id,
              loginMethod,
              isNewAccount: false,
            }).catch((err) => console.debug('[Security Alert Background Trigger]:', err));
          } else {
            sessionStorage.removeItem('smartrun_just_registered');
          }
        }
      } else {
        if (!isLoggingOutRef.current && !isUserLoggingOut()) {
          const saved = getSavedUserProfile();
          if (saved?.id || activeUserIdRef.current) return;
        }
        if (isLoggingOutRef.current || isUserLoggingOut()) {
          activeUserIdRef.current = null;
          setActiveUserScope(null);
          setUserProfile(null);
          setUserPhone(null);
          setUserName('');
          setOrders([]);
          setSavedAddresses([]);
          setCartItems(getLocalCartItems());
          setupUserSubscriptions();
        }
      }
    });

    // Initial default subscriptions for guests
    setupUserSubscriptions();

    // Load live catalog directly from Supabase (Strict Database Mode)
    fetchProductsFromSupabase()
      .then((data) => {
        if (data && data.length > 0) setProducts(data);
      })
      .catch(console.warn);

    // Real-time listener: updates automatically whenever products table changes in Supabase
    const prodChannel = supabase
      .channel('app_products_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        () => {
          fetchProductsFromSupabase()
            .then((data) => {
              if (data && data.length > 0) {
                setProducts(data);
              }
            })
            .catch(console.warn);
        }
      )
      .subscribe();

    return () => {
      clearTimeout(loadingWatchdogTimer);
      unsubAuth();
      supabase.removeChannel(prodChannel);
      document.removeEventListener('visibilitychange', syncProfileOnFocus);
      window.removeEventListener('focus', syncProfileOnFocus);
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleExpiredSessionRedirect);
      if (unsubscribeOrdersRef.current) unsubscribeOrdersRef.current();
      if (unsubscribeAddressesRef.current) unsubscribeAddressesRef.current();
      if (unsubscribeProfileRef.current) unsubscribeProfileRef.current();
    };
  }, []);

  // Deep Link Listener for Native Capacitor App (smartrun://product/:id, smartrun://login, etc.)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const handleDeepUrl = (urlStr: string) => {
      try {
        if (!urlStr) return;

        // Automatically close in-app Chrome Custom Tab if active
        Browser.close().catch(() => {});

        // Check if OAuth callback with tokens or auth code
        if (
          urlStr.includes('#access_token') ||
          urlStr.includes('?access_token') ||
          urlStr.includes('access_token=') ||
          urlStr.includes('code=') ||
          urlStr.includes('error_description')
        ) {
          // Normalize URL for parsing (support smartrun://, in.smartrun.app://, and legacy buildnow://)
          const normalizedUrl = urlStr.startsWith('smartrun://')
            ? urlStr.replace('smartrun://', 'https://www.smartrun.in/')
            : urlStr.startsWith('in.smartrun.app://')
            ? urlStr.replace('in.smartrun.app://', 'https://www.smartrun.in/')
            : urlStr.startsWith('buildnow://')
            ? urlStr.replace('buildnow://', 'https://www.smartrun.in/')
            : urlStr;

          try {
            const parsedObj = new URL(normalizedUrl);
            const queryParams = parsedObj.searchParams;

            // 1. Check for error description
            const errorDesc = queryParams.get('error_description');
            if (errorDesc) {
              Browser.close().catch(() => {});
              showToast(`Login failed: ${decodeURIComponent(errorDesc)}`, 'error');
              navigate('/login');
              return;
            }

            const isPasswordRecovery =
              urlStr.includes('reset-password') ||
              queryParams.get('type') === 'recovery';

            // Check both query and hash fragments
            const hashIdx = urlStr.indexOf('#');
            const hashStr = hashIdx !== -1 ? urlStr.substring(hashIdx + 1) : '';
            const hashParams = new URLSearchParams(hashStr);

            // 2. Check for PKCE Authorization Code (?code=... or #code=...)
            const authCode = queryParams.get('code') || hashParams.get('code');
            if (authCode) {
              supabase.auth.exchangeCodeForSession(authCode)
                .then(({ data, error }) => {
                  Browser.close().catch(() => {});
                  if (error) {
                    console.warn('exchangeCodeForSession error:', error);
                    showToast('Verification failed. Please try again.', 'error');
                  } else if (data?.session) {
                    try {
                      localStorage.removeItem('giriraj_pending_native_oauth');
                      localStorage.removeItem('giriraj_oauth_from_android_app');
                    } catch {}
                    if (isPasswordRecovery) {
                      showToast('Please enter your new password.', 'success');
                      navigate('/reset-password');
                    } else {
                      showToast('Welcome back! Successfully logged in.', 'success');
                      navigate('/');
                    }
                  }
                })
                .catch((err) => {
                  Browser.close().catch(() => {});
                  console.warn('exchangeCode error:', err);
                });
              return;
            }

            // 3. Check for tokens in hash or query (?access_token=... or #access_token=...)
            const accessToken = hashParams.get('access_token') || queryParams.get('access_token');
            const refreshToken = hashParams.get('refresh_token') || queryParams.get('refresh_token');
            const isRecoveryFromHash = isPasswordRecovery || hashParams.get('type') === 'recovery' || queryParams.get('type') === 'recovery';
            if (accessToken) {
              supabase.auth.setSession({
                access_token: accessToken,
                refresh_token: refreshToken || ''
              })
                .then(({ data, error }) => {
                  Browser.close().catch(() => {});
                  if (!error && data?.session) {
                    try {
                      localStorage.removeItem('smartrun_oauth_target');
                      sessionStorage.removeItem('smartrun_oauth_target');
                      localStorage.removeItem('giriraj_pending_native_oauth');
                      localStorage.removeItem('giriraj_oauth_from_android_app');
                    } catch {}
                    if (isRecoveryFromHash) {
                      showToast('Please enter your new password.', 'success');
                      navigate('/reset-password');
                    } else {
                      showToast('Welcome back! Successfully logged in.', 'success');
                      navigate('/');
                    }
                  }
                })
                .catch((e) => {
                  Browser.close().catch(() => {});
                  console.warn('Supabase setSession from deep link notice:', e);
                });
              return;
            }
          } catch (urlParseErr) {
            console.warn('Error parsing auth deep link:', urlParseErr);
          }
          Browser.close().catch(() => {});
          if (urlStr.includes('reset-password')) {
            navigate('/reset-password');
          } else {
            navigate('/');
          }
          return;
        }

        let path = '';
        let queryParams: URLSearchParams | null = null;
        if (urlStr.startsWith('smartrun://')) {
          const raw = urlStr.replace('smartrun://', '');
          const parts = raw.split('?');
          path = parts[0].startsWith('/') ? parts[0] : `/${parts[0]}`;
          if (parts[1]) queryParams = new URLSearchParams(parts[1]);
        } else if (urlStr.startsWith('buildnow://')) {
          const raw = urlStr.replace('buildnow://', '');
          const parts = raw.split('?');
          path = parts[0].startsWith('/') ? parts[0] : `/${parts[0]}`;
          if (parts[1]) queryParams = new URLSearchParams(parts[1]);
        } else {
          try {
            const parsed = new URL(urlStr);
            path = parsed.pathname;
            queryParams = parsed.searchParams;
          } catch {
            path = urlStr;
          }
        }

        const cleanPath = path.replace(/\/+$/, '');
        const segments = cleanPath.split('/').filter(Boolean);

        // Check if item_id is provided in query params (e.g. ?item_id=b5d951fa-88f8-4b21-8c5e-cf7a2cbefa0a)
        const queryItemId = queryParams?.get('item_id');

        // Case 1: Product deep link e.g. /electrical/product/:id, /construction/product/:id, or /product/:id
        if (segments.includes('product')) {
          const prodIdx = segments.indexOf('product');
          const productId = segments[prodIdx + 1] || queryItemId;
          if (productId) {
            const isConstruction = segments.includes('construction');
            const targetRoute = isConstruction
              ? `/construction/product/${encodeURIComponent(productId)}`
              : `/electrical/product/${encodeURIComponent(productId)}`;
            navigate(targetRoute);
            return;
          }
        }

        // Case 1b: item_id query parameter present without product in path
        if (queryItemId) {
          navigate(`/electrical/product/${encodeURIComponent(queryItemId)}`);
          return;
        }

        // Case 2: Standard route deep links (e.g. smartrun://electrical, smartrun://orders, etc.)
        if (segments.length > 0) {
          navigate(`/${segments.join('/')}`);
        }
      } catch (err) {
        console.warn('Error handling deep link URL:', err, urlStr);
      }
    };

    // Expose deep link handler for Android WebViews or custom bridges
    try {
      (window as any).handleAppDeepUrl = handleDeepUrl;
    } catch {}

    // Listen for runtime deep link events (app already open or resumed from background)
    const listenerPromise = CapApp.addListener('appUrlOpen', (data) => {
      handleDeepUrl(data.url);
    });

    // Listen for app resumption from background (e.g. user returning from Chrome Custom Tab or reopening app)
    const stateListenerPromise = CapApp.addListener('appStateChange', (state) => {
      if (state.isActive) {
        try {
          if (
            localStorage.getItem('smartrun_oauth_target') ||
            sessionStorage.getItem('smartrun_oauth_target') ||
            localStorage.getItem('giriraj_pending_native_oauth')
          ) {
            Browser.close().catch(() => {});
          }
        } catch {}
        supabase.auth.getSession().then(({ data }) => {
          const expireAndRedirectToLogin = () => {
            if (isLoggingOutRef.current || isUserLoggingOut()) return;
            clearUserProfile();
            clearServerAuthToken();
            activeUserIdRef.current = null;
            setActiveUserScope(null);
            setUserProfile(null);
            setUserPhone(null);
            setUserName('');
            if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
              navigate('/login', { replace: true });
            }
          };

          if (data?.session) {
            try {
              localStorage.removeItem('smartrun_oauth_target');
              sessionStorage.removeItem('smartrun_oauth_target');
            } catch {}
            // If token is expiring or expired, refresh strictly via stored refresh token
            const now = Math.floor(Date.now() / 1000);
            const exp = data.session.expires_at || 0;
            if (exp > 0 && exp <= now + 120) {
              supabase.auth.refreshSession().then((res) => {
                if (
                  !res.data?.session &&
                  exp <= now &&
                  shouldRedirectToLoginOnRefreshFailure({
                    hadSavedSession: true,
                    isLoggingOut: isLoggingOutRef.current || isUserLoggingOut(),
                    error: res.error || new Error('Refresh token expired')
                  })
                ) {
                  expireAndRedirectToLogin();
                }
              }).catch(() => {});
            }
          } else {
            // Renew strictly via stored refresh token; if that fails for a logged-in user, send to /login for fresh OTP
            const saved = getSavedUserProfile();
            const hadSavedSession = Boolean(saved?.id || activeUserIdRef.current);
            if (!hadSavedSession) return;
            supabase.auth.refreshSession().then((res) => {
              if (
                !res.data?.session &&
                shouldRedirectToLoginOnRefreshFailure({
                  hadSavedSession,
                  isLoggingOut: isLoggingOutRef.current || isUserLoggingOut(),
                  error: res.error || new Error('Refresh token expired')
                })
              ) {
                expireAndRedirectToLogin();
              }
            }).catch(() => {});
          }
        }).catch(() => {});
      }
    });

    // Check cold-start launch URL
    CapApp.getLaunchUrl()
      .then((launchData) => {
        if (launchData?.url) {
          handleDeepUrl(launchData.url);
        }
      })
      .catch((err) => console.warn('Capacitor getLaunchUrl notice:', err));

    return () => {
      listenerPromise.then((handle) => handle.remove()).catch(() => {});
      stateListenerPromise.then((handle) => handle.remove()).catch(() => {});
    };
  }, [navigate]);

  // Unified Smart Back Navigation (shared between hardware back button, Android gesture navigation, and touch edge swipe)
  const handleSmartBackNavigation = useCallback(() => {
    // 1. Modals Priority (close top-most overlay first)
    if (isAddProductOpen) {
      setIsAddProductOpen(false);
      return;
    }
    if (selectedProductQuickView) {
      setSelectedProductQuickView(null);
      return;
    }
    if (isLiveOrderModalOpen) {
      setIsLiveOrderModalOpen(false);
      return;
    }
    if (isLocationModalOpen) {
      setIsLocationModalOpen(false);
      return;
    }
    if (addressToEdit) {
      setAddressToEdit(null);
      return;
    }
    if (isAiAssistantOpen) {
      setIsAiAssistantOpen(false);
      return;
    }
    if (isInstallModalOpen) {
      setIsInstallModalOpen(false);
      return;
    }
    if (isDeviceLocationPromptOpen) {
      setIsDeviceLocationPromptOpen(false);
      return;
    }

    // 2. Dispatch custom event for child components (such as ProfileView individual sub-pages or modal drawers)
    const backEvent = new CustomEvent('smartrun:hardware-back', { cancelable: true });
    const wasPrevented = !window.dispatchEvent(backEvent);
    if (wasPrevented) {
      return; // Handled by active child component (e.g. Profile sub-page returned to main Profile menu)
    }

    const currentPath = location.pathname;

    // 3. Home Root: If at home root on native platform, exit app smoothly
    if (currentPath === '/' || currentPath === '' || currentPath === '/home') {
      if (Capacitor.isNativePlatform()) {
        CapApp.exitApp();
      }
      return;
    }

    // 4. Login Page: Return to previous browsing page; never leave immediately after returning
    // from an Android Autofill sheet, SMS consent dialog, or Firebase captcha overlay.
    if (currentPath === '/login' || currentPath === '/auth') {
      if (Capacitor.isNativePlatform()) {
        const lastFocusTs = Number((window as any).__SMARTRUN_LAST_RESUME_TS__ || 0);
        if (lastFocusTs && Date.now() - lastFocusTs < 3500) {
          return;
        }
        try {
          if (
            localStorage.getItem('smartrun_pending_phone_otp_v1') ||
            (window as any).SmartRunOtp?.getPendingVerification?.()
          ) {
            return;
          }
        } catch {}
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
          try { (document.activeElement as HTMLElement).blur(); } catch {}
          return;
        }
      }
      if (typeof window !== 'undefined' && window.history.state && window.history.state.idx > 0) {
        navigate(-1);
      } else {
        navigate('/', { replace: true });
      }
      return;
    }

    // 5. Product Detail Pages: Return to previous list or appropriate catalog
    if (currentPath.includes('/product/')) {
      if (typeof window !== 'undefined' && window.history.state && window.history.state.idx > 0) {
        navigate(-1);
      } else {
        const isConst = currentPath.includes('/construction');
        navigate(isConst ? '/construction' : '/electrical');
      }
      return;
    }

    // 6. Policy & Info Sub-pages (Return to Profile if authenticated, else to Storefront)
    if (
      currentPath === '/shipping' ||
      currentPath === '/shipping-policy' ||
      currentPath === '/shipping-and-return-policy' ||
      currentPath === '/return' ||
      currentPath === '/return-policy' ||
      currentPath === '/returns' ||
      currentPath === '/refund' ||
      currentPath === '/refund-policy' ||
      currentPath === '/refunds' ||
      currentPath === '/privacy' ||
      currentPath === '/privacy-policy' ||
      currentPath === '/terms' ||
      currentPath === '/terms-of-service' ||
      currentPath === '/how-to-use' ||
      currentPath === '/guide' ||
      currentPath === '/faq' ||
      currentPath === '/faqs' ||
      currentPath === '/delete' ||
      currentPath === '/account-deletion'
    ) {
      navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/');
      return;
    }

    // 7. Profile Menu: Return to main menu if on subpage, else return to Storefront
    if (currentPath === '/profile') {
      if (location.search && (location.search.includes('sub=') || location.search.includes('page='))) {
        navigate('/profile', { replace: false });
        return;
      }
      navigate('/');
      return;
    }

    // 7b. Guest Menu: Return to main guest menu if on subpage, else return to Storefront
    if (currentPath === '/menu') {
      if (location.search && (location.search.includes('sub=') || location.search.includes('page='))) {
        navigate('/menu', { replace: false });
        return;
      }
      navigate('/');
      return;
    }

    // 8. Technicians Detail Page: Return to Technicians list
    if (currentPath.startsWith('/technicians/') && currentPath !== '/technicians') {
      if (typeof window !== 'undefined' && window.history.state && window.history.state.idx > 0) {
        navigate(-1);
      } else {
        navigate('/technicians');
      }
      return;
    }

    // 9. All other views (Cart, Orders, Listings)
    if (typeof window !== 'undefined' && window.history.state && window.history.state.idx > 0) {
      navigate(-1);
    } else {
      navigate('/');
    }
  }, [
    isAddProductOpen,
    selectedProductQuickView,
    isLiveOrderModalOpen,
    isLocationModalOpen,
    addressToEdit,
    isAiAssistantOpen,
    isInstallModalOpen,
    isDeviceLocationPromptOpen,
    location.pathname,
    location.search,
    isAuthenticated,
    navigate
  ]);

  // Universal Edge Swipe Back Gesture for all individual pages & modals
  const isHomeRoot = location.pathname === '/' || location.pathname === '' || location.pathname === '/home';
  const hasActiveModal = isAddProductOpen || !!selectedProductQuickView || isLiveOrderModalOpen || isLocationModalOpen || isDeviceLocationPromptOpen || !!addressToEdit || isAiAssistantOpen || isInstallModalOpen;

  useEdgeSwipeBack({
    disabled: isHomeRoot && !hasActiveModal,
    onBack: handleSmartBackNavigation
  });

  // Android hardware back button handler for native platform
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const backListenerPromise = CapApp.addListener('backButton', () => {
      handleSmartBackNavigation();
    });

    return () => {
      backListenerPromise.then((handle) => handle.remove()).catch(() => {});
    };
  }, [handleSmartBackNavigation]);

  // Initialize @capacitor/push-notifications for real-time order status updates & alerts
  useEffect(() => {
    initPushNotifications((targetPath, orderId) => {
      if (orderId) {
        navigate(`/orders?orderId=${encodeURIComponent(orderId)}`);
      } else if (targetPath) {
        navigate(targetPath);
      }
    }).catch((err) => console.warn('Push notification init notice:', err));

    const handleForegroundPush = (e: Event) => {
      const customEvent = e as CustomEvent;
      const { title, body } = customEvent.detail || {};
      if (title) {
        showToast(`${title}: ${body || 'Order status update received'}`, 'success', 5000);
      }
    };

    window.addEventListener('giriraj:order-push-received', handleForegroundPush);
    return () => {
      window.removeEventListener('giriraj:order-push-received', handleForegroundPush);
    };
  }, [navigate]);

  // Whenever userProfile changes or authenticates, sync stored FCM token with Supabase
  useEffect(() => {
    if (userProfile?.id) {
      syncStoredPushTokenToSupabase(userProfile.id);
    }
  }, [userProfile?.id]);

  // Guest Browsing Parity (Native Phone App & Web Browsers):
  // Users can freely browse all products, details, and cart on launch without logging in.
  // Login is only requested when saving items for later/wishlist, placing an order, or opening Profile/Orders.

  const navigationType = useNavigationType();

  // Reset scroll strictly when navigating to a new page (pathname change), avoiding jitter when typing search queries
  // and preserving "More Products" return scroll when navigating back (POP) from a chosen product card.
  useEffect(() => {
    if (
      hasMoreProductsReturnAnchor({
        locationKey: location.key,
        pathname: location.pathname,
        navigationType
      })
    ) {
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [location.pathname, location.key, navigationType]);

  // Record in-session route history & GA4 Page View / Referral detection on route change
  useEffect(() => {
    recordAppRouteVisit(location.pathname + location.search);
    initShareReferralTracker(location.pathname, location.search);
    trackPageView(location.pathname + location.search);
  }, [location.pathname, location.search]);

  // Memoized Cart Totals & Stable Handlers (prevents redundant re-renders of Header, FloatingBottomNav, HomePage, & Listings)
  const cartCount = useMemo(() => cartItems.reduce((acc, item) => acc + item.quantity, 0), [cartItems]);
  const cartTotal = useMemo(() => cartItems.reduce((acc, item) => acc + (item.product.price * item.quantity), 0), [cartItems]);

  // Warm primary lazy route chunks during idle slices after first paint for instant tab switches
  useEffect(() => {
    return scheduleIdlePrefetch(['electrical', 'construction', 'technicians', 'cart', 'product'], {
      initialDelayMs: 900,
      stepDelayMs: 200
    });
  }, []);

  const handleOpenLocationModal = useCallback(() => setIsLocationModalOpen(true), []);
  const handleOpenCart = useCallback(() => {
    startTransition(() => navigate('/cart'));
  }, [navigate]);
  const handleOpenProfile = useCallback(() => {
    startTransition(() => navigate('/profile'));
  }, [navigate]);
  const handleOpenLiveOrder = useCallback(() => {
    startTransition(() => navigate('/live-order'));
  }, [navigate]);
  const handleOpenAiAssistant = useCallback(() => setIsAiAssistantOpen(true), []);
  const handleOpenInstallApp = useCallback(() => setIsInstallModalOpen(true), []);
  const handleOpenQuickView = useCallback((prod: Product) => {
    setSelectedProductQuickView(prod);
    trackProductView(prod);
  }, []);
  const handleNavigateHomeCategory = useCallback((categoryName: string) => {
    startTransition(() => {
      if (categoryName.toLowerCase().includes('wire') || categoryName.toLowerCase().includes('switch') || categoryName.toLowerCase().includes('electric')) {
        setActiveCategory('electrical');
        navigate('/electrical');
      } else {
        setActiveCategory('construction');
        navigate('/construction');
      }
    });
  }, [navigate]);

  const handleAddToCart = useCallback((product: Product, quantityToAdd: number = 1) => {
    if (!product || product.id === undefined || product.id === null) return;
    const prodIdStr = String(product.id);
    const productCol = product.selectedColor || undefined;
    const qtyToAdd = Math.max(1, Number(quantityToAdd) || 1);

    hapticMedium();
    trackGAAddToCart(product, qtyToAdd, productCol);

    setCartItems((prev) => {
      const existingIndex = prev.findIndex(
        (i) =>
          String(i.product.id) === prodIdStr &&
          (i.selectedColor || i.product.selectedColor || undefined) === productCol
      );
      let updated: CartItem[];
      let targetQty = qtyToAdd;

      if (existingIndex !== -1) {
        const existing = prev[existingIndex];
        targetQty = Math.min(100, (existing.quantity || 0) + qtyToAdd);
        updated = prev.map((item, idx) =>
          idx === existingIndex ? { ...item, quantity: targetQty } : item
        );
      } else {
        const newItem: CartItem = {
          product: {
            ...product,
            id: prodIdStr,
            price: Number(product.price || 0)
          },
          quantity: targetQty,
          selectedColor: productCol
        };
        updated = [...prev, newItem];
      }

      // Sync to Supabase in background
      syncCartItemToSupabase(prodIdStr, targetQty, productCol).catch(() => {});
      return updated;
    });
  }, []);

  const handleUpdateCartQuantity = useCallback((productId: string, delta: number, color?: string) => {
    const prodIdStr = String(productId);
    hapticLight();

    setCartItems((prev) => {
      let updatedQtyForSync: number | null = null;
      let targetColorForSync: string | undefined = color;

      const updated = prev
        .map((i) => {
          const matchColor = color !== undefined ? (i.selectedColor || i.product.selectedColor) === color : true;
          if (String(i.product.id) === prodIdStr && matchColor) {
            const newQty = i.quantity + delta;
            targetColorForSync = i.selectedColor;
            if (delta > 0) {
              trackGAAddToCart(i.product, delta, i.selectedColor);
            } else if (delta < 0) {
              trackGARemoveFromCart(i.product, Math.abs(delta));
            }
            if (newQty <= 0) {
              hapticWarning();
              updatedQtyForSync = 0;
              return null; // remove from cart when reaching 0
            }
            const clampedQty = Math.min(100, Math.max(1, newQty));
            updatedQtyForSync = clampedQty;
            return { ...i, quantity: clampedQty };
          }
          return i;
        })
        .filter(Boolean) as CartItem[];

      if (updatedQtyForSync === 0) {
        removeCartItemFromSupabase(prodIdStr).catch(() => {});
      } else if (updatedQtyForSync !== null) {
        syncCartItemToSupabase(prodIdStr, updatedQtyForSync, targetColorForSync).catch(() => {});
      }

      return updated;
    });
  }, []);

  const handleRemoveCartItem = useCallback((productId: string, color?: string) => {
    const prodIdStr = String(productId);
    hapticWarning();
    removeCartItemFromSupabase(prodIdStr).catch(() => {});
    setCartItems((prev) => {
      const itemToRemove = prev.find(
        (i) =>
          String(i.product.id) === prodIdStr &&
          (color === undefined || (i.selectedColor || i.product.selectedColor) === color)
      );
      if (itemToRemove) {
        trackGARemoveFromCart(itemToRemove.product, itemToRemove.quantity);
      }
      return prev.filter(
        (i) =>
          !(
            String(i.product.id) === prodIdStr &&
            (color === undefined || (i.selectedColor || i.product.selectedColor) === color)
          )
      );
    });
  }, []);

  const handleClearCart = useCallback(() => {
    hapticWarning();
    clearCartInSupabase().catch(() => {});
    setCartItems([]);
  }, []);

  const handleUpdateItemColor = useCallback((productId: string, oldColor: string | undefined, newColor: string) => {
    const prodIdStr = String(productId);
    setCartItems((prev) => {
      const existingNewColorIndex = prev.findIndex(
        (i) => String(i.product.id) === prodIdStr && (i.selectedColor || i.product.selectedColor) === newColor
      );

      const targetItemIndex = prev.findIndex(
        (i) => String(i.product.id) === prodIdStr && (i.selectedColor || i.product.selectedColor) === oldColor
      );

      if (targetItemIndex === -1) return prev;

      const targetItem = prev[targetItemIndex];
      let updated: CartItem[];

      // If item with newColor already exists in cart, merge quantities
      if (existingNewColorIndex !== -1 && existingNewColorIndex !== targetItemIndex) {
        const mergedQty = Math.min(100, prev[existingNewColorIndex].quantity + targetItem.quantity);
        syncCartItemToSupabase(prodIdStr, mergedQty, newColor).catch(() => {});
        updated = prev
          .filter((_, idx) => idx !== targetItemIndex)
          .map((item, idx) =>
            idx === (existingNewColorIndex > targetItemIndex ? existingNewColorIndex - 1 : existingNewColorIndex)
              ? { ...item, quantity: mergedQty, selectedColor: newColor }
              : item
          );
      } else {
        // Otherwise just change the color of the target item
        syncCartItemToSupabase(prodIdStr, targetItem.quantity, newColor).catch(() => {});
        updated = prev.map((item, idx) =>
          idx === targetItemIndex
            ? {
                ...item,
                selectedColor: newColor,
                product: {
                  ...item.product,
                  selectedColor: newColor
                }
              }
            : item
        );
      }
      return updated;
    });
  }, []);

  // Header & BottomNav Tab change handler with non-blocking React transition
  const handleTabChange = useCallback((tab: string) => {
    startTransition(() => {
      if (tab === 'home') {
        navigate('/');
      } else if (tab === 'electrical') {
        navigate('/electrical');
      } else if (tab === 'construction') {
        navigate('/construction');
      } else if (tab === 'technicians' || tab === 'technician') {
        navigate('/technicians');
      } else if (tab === 'services' || tab === 'wiring') {
        navigate('/electrical');
      } else if (tab === 'orders') {
        navigate('/orders');
      } else if (tab === 'profile') {
        navigate('/profile');
      } else if (tab === 'cart') {
        navigate('/cart');
      } else if (tab === 'privacy') {
        navigate('/privacy');
      } else if (tab === 'terms') {
        navigate('/terms');
      }
    });
  }, [navigate]);

  const handleCategorySelect = useCallback((cat: string) => {
    hapticLight();
    startTransition(() => {
      setActiveCategory(cat);
      if (cat === 'electrical') {
        navigate('/electrical');
      } else if (cat === 'construction') {
        navigate('/construction');
      } else {
        navigate('/');
      }
    });
  }, [navigate]);

  // Pull-to-refresh handler: refreshes live catalog, orders, profile & offline sync queue
  const handleRefreshAll = useCallback(async () => {
    try {
      const promises: Promise<any>[] = [
        fetchProductsFromSupabase().then((data) => {
          if (data && data.length > 0) setProducts(data);
        }),
        fetchUserOrders().then((freshOrders) => {
          if (freshOrders) setOrders(freshOrders);
        }),
        fetchCartItemsFromSupabase().then((dbCart) => {
          if (dbCart !== null) setCartItems(dbCart);
        }),
        retryPendingSync()
      ];

      const currentUserId = activeUserIdRef.current;
      if (currentUserId) {
        promises.push(
          fetchUserProfileFromSupabase(currentUserId).then((cloudProf) => {
            if (cloudProf && !isLoggingOutRef.current && activeUserIdRef.current === currentUserId) {
              setUserProfile((prev) => mergeStableUserProfile(prev, { ...cloudProf, id: currentUserId }));
            }
          })
        );
      }

      await Promise.allSettled(promises);
      showToast('Live catalog & order status synced', 'success', 2500);
    } catch (err) {
      console.warn('Pull-to-refresh sync error:', err);
    }
  }, []);

  const handleAuthSuccess = (phone: string, name: string, email?: string, userObj?: any, options?: { isNewRegistration?: boolean }) => {
    isLoggingOutRef.current = false;
    // 1. Sanitize incoming parameters (strip internal placeholder domain)
    const cleanEmail = email && !email.includes('@girirajpower.internal') ? email : '';
    let finalPhone = phone ? cleanPhoneAutofill(phone) : '';
    let finalName = sanitizeCustomerName(name) || 'Customer';

    // 2. Fetch authenticated Supabase user to establish scope and isolation
    let authUser: any = userObj || null;
    const userMeta = authUser?.user_metadata || {};
    const effectiveUserId = userMeta.master_user_id || userMeta.linked_user_id || authUser?.id || (finalPhone ? `uid_${finalPhone}` : undefined);
    const authId = effectiveUserId;
    const scope = effectiveUserId ? `uid_${effectiveUserId}` : (authUser ? getUserScopeKeyFromUser(authUser) : (finalPhone ? `phone_${finalPhone}` : null));
    if (scope) {
      setActiveUserScope(scope);
    }
    if (authId) {
      activeUserIdRef.current = authId;
    }

    const metaRealEmail = userMeta.real_email && !userMeta.real_email.includes('@girirajpower.internal') ? userMeta.real_email : '';
    const resolvedCleanEmail = cleanEmail || metaRealEmail;

    // 3. Clear previous user's cached in-memory state (orders & addresses)
    setOrders([]);
    setSavedAddresses(getStoredAddresses(scope || undefined));

    // 4. Construct optimistic UserProfile immediately without waiting for network calls
    const optimisticProf: UserProfile = {
      id: authId,
      phone: finalPhone,
      phoneVerified: Boolean(finalPhone),
      name: finalName || userMeta.full_name || userMeta.name || 'Customer',
      email: resolvedCleanEmail,
      emailVerified: Boolean(resolvedCleanEmail),
      photoURL: userMeta.avatar_url || userMeta.picture || undefined,
      dob: userMeta.dob || userMeta.birth_date || '',
      walletBalance: 0,
      refundBalance: 0,
      cashbackBalance: 0
    };

    // 5. Instantly flush state and navigate to target destination with zero delay
    let targetRedirect = '/';
    try {
      const urlParams = new URLSearchParams(window.location.search);
      targetRedirect = urlParams.get('redirect') || sessionStorage.getItem('auth_redirect_target') || '/';
      sessionStorage.removeItem('auth_redirect_target');
    } catch {}

    flushSync(() => {
      isLoggingOutRef.current = false;
      setIsLoggingOut(false);
      setUserProfile(optimisticProf);
      setUserPhone(finalPhone || null);
      setUserName(optimisticProf.name);
    });
    navigate(targetRedirect, { replace: true });
    // Sync stored FCM push token to Supabase for newly authenticated user
    syncStoredPushTokenToSupabase(effectiveUserId || authId);

    // Synchronize session to Cloud Run backend (mints secure httpOnly cookie and Bearer session token)
    syncServerSession({
      id: authId,
      phone: finalPhone || undefined,
      email: resolvedCleanEmail || undefined,
      name: finalName || 'Customer',
      role: 'customer'
    }).catch(() => {});

    // Dispatch real-time security alert email whenever an existing customer signs in (with email or phone account)
    // Brand new accounts undergoing initial registration skip this alert and receive the Welcome Email
    const isNewRegistration = options?.isNewRegistration === true || sessionStorage.getItem('smartrun_just_registered') === 'true';
    if (!isNewRegistration && resolvedCleanEmail) {
      sendLoginNotificationEmail({
        email: resolvedCleanEmail,
        name: finalName || 'Customer',
        phone: finalPhone || undefined,
        accountId: resolvedCleanEmail || (finalPhone ? `+91 ${finalPhone}` : undefined),
        userId: authId || undefined,
        loginMethod: finalPhone ? 'Phone Number & OTP' : 'Email & Password / Session',
        isNewAccount: false
      }).catch((err) => console.debug('[Security Alert Background Trigger]:', err));
    }

    // 6. Non-blocking asynchronous sync for cloud profile in the background
    (async () => {
      try {
        if (!authUser) {
          const { data } = await supabase.auth.getUser();
          authUser = data?.user || null;
        }
        const targetUid = effectiveUserId || authUser?.id || authId;
        if (targetUid) {
          const cloudProf = await fetchUserProfileFromSupabase(targetUid);
          if (cloudProf && !isLoggingOutRef.current && activeUserIdRef.current === targetUid) {
            const cloudEmailClean =
              cloudProf.email && !cloudProf.email.includes('@girirajpower.internal') ? cloudProf.email : resolvedCleanEmail;
            
            // If email became known only after cloud profile resolution, send security alert for existing user
            if (cloudEmailClean && !resolvedCleanEmail && !isNewRegistration) {
              sendLoginNotificationEmail({
                email: cloudEmailClean,
                name: cloudProf.name || finalName || 'Customer',
                phone: finalPhone || undefined,
                accountId: cloudEmailClean,
                userId: targetUid,
                loginMethod: finalPhone ? 'Phone Number & OTP' : 'Email & Password / Session',
                isNewAccount: false
              }).catch(() => {});
            }

            setUserProfile((prev) => {
              if (isLoggingOutRef.current || !activeUserIdRef.current) return null;
              return mergeStableUserProfile(prev || optimisticProf, {
                ...cloudProf,
                id: targetUid,
                phone: cleanPhoneAutofill(cloudProf.phone || finalPhone || prev?.phone || ''),
                name: cloudProf.name || finalName || prev?.name || 'Customer',
                email: cloudEmailClean || prev?.email || '',
                emailVerified: Boolean(cloudEmailClean || prev?.emailVerified)
              });
            });
          }
        }
      } catch (err) {
        console.debug('[Background Profile Sync Notice]:', err);
      }
    })();
  };

  const handleLogout = async () => {
    isLoggingOutRef.current = true;
    activeUserIdRef.current = null;
    subscribedUserIdRef.current = null;

    // Reset session alert key and any persisted pending OTP session synchronously before /login mounts
    try {
      sessionStorage.removeItem('giriraj_session_alert_sent');
    } catch {}
    durableRemoveItem(NATIVE_PENDING_PHONE_OTP_STORAGE_KEY);
    clearNativePendingPhoneVerification();

    // 1. Immediately cancel all active real-time subscriptions to prevent background queries
    if (unsubscribeOrdersRef.current) {
      try { unsubscribeOrdersRef.current(); } catch {}
      unsubscribeOrdersRef.current = null;
    }
    if (unsubscribeAddressesRef.current) {
      try { unsubscribeAddressesRef.current(); } catch {}
      unsubscribeAddressesRef.current = null;
    }
    if (unsubscribeProfileRef.current) {
      try { unsubscribeProfileRef.current(); } catch {}
      unsubscribeProfileRef.current = null;
    }

    // 2. Synchronously clear auth and session state using flushSync
    // This flips isAuthenticated to false synchronously so the unauthenticated tree mounts immediately
    flushSync(() => {
      setIsLoggingOut(true);
      setActiveUserScope(null);
      setUserProfile(null);
      setUserPhone(null);
      setUserName('');
      setOrders([]);
      setSavedAddresses([]);
      setCartItems(getLocalCartItems());
    });

    // 3. Immediately transition the route to /login with zero delay
    navigate('/login', { replace: true });

    // 4. Perform background storage purge and Supabase/Firebase/Server sign out asynchronously
    signOutUser().catch((err) => {
      console.debug('Background signout note:', err);
    });
    serverLogout().catch(() => {});
  };

  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
    <div className="min-h-screen bg-slate-50 flex flex-col text-slate-900 selection:bg-yellow-400 selection:text-black">
      {/* Dynamic SEO Meta & Structured Data Manager */}
      <SEOHead />
      
      {/* Top Header - Hidden when viewing profile, guest menu, live-order, cart, delete account, login, auth, sitemap, or reset-password */}
      {location.pathname !== '/profile' &&
        location.pathname !== '/menu' &&
        location.pathname !== '/login' &&
        location.pathname !== '/auth' &&
        location.pathname !== '/reset-password' &&
        location.pathname !== '/sitemap' &&
        !location.pathname.startsWith('/live-order') &&
        !location.pathname.startsWith('/cart') &&
        !location.pathname.startsWith('/delete') &&
        !location.pathname.startsWith('/account-deletion') &&
        !location.pathname.startsWith('/how-to-use') &&
        !location.pathname.startsWith('/privacy') &&
        !location.pathname.startsWith('/terms') &&
        !location.pathname.startsWith('/faq') &&
        !location.pathname.startsWith('/faqs') &&
        !location.pathname.startsWith('/shipping') &&
        !location.pathname.startsWith('/return') &&
        !location.pathname.startsWith('/refund') &&
        !location.pathname.startsWith('/about') &&
        !location.pathname.startsWith('/app') &&
        !location.pathname.startsWith('/download') &&
        !location.pathname.startsWith('/delivery-areas') &&
        !location.pathname.startsWith('/service-areas') &&
        !location.pathname.startsWith('/contact') &&
        !location.pathname.startsWith('/support') &&
        !location.pathname.startsWith('/technicians/') &&
        !location.pathname.startsWith('/personal-info') &&
        !location.pathname.startsWith('/admin') &&
        activeTab !== 'cart' &&
        !selectedProductQuickView && (
        <Header
          currentArea={currentArea}
          activeAddress={activeSavedAddress}
          onOpenLocationModal={handleOpenLocationModal}
          isLocationFetching={isLocationFetching}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          allProducts={products}
          cartCount={cartCount}
          cartTotal={cartTotal}
          onOpenCart={handleOpenCart}
          userPhone={userPhone}
          userName={userName}
          userPhoto={userProfile?.photoURL}
          userProfile={userProfile}
          onOpenAuth={handleOpenProfile}
          onOpenAiAssistant={handleOpenAiAssistant}
          activeTab={activeTab}
          onTabChange={handleTabChange}
          activeCategory={activeCategory}
          onSelectCategory={handleCategorySelect}
          onOpenInstallApp={handleOpenInstallApp}
        />
      )}

      {/* Main App Content View with Routes */}
      <main key={location.pathname} className="flex-1 animate-page-enter">
        <Suspense
          fallback={
            location.pathname === '/' ? (
              <HomePageRouteSkeleton />
            ) : location.pathname === '/electrical' ? (
              <CatalogRouteSkeleton label="Loading electrical catalog" />
            ) : location.pathname === '/construction' ? (
              <CatalogRouteSkeleton label="Loading construction catalog" />
            ) : (
              <div className="min-h-screen bg-white" aria-busy="true" />
            )
          }
        >
          <Routes>
          {/* FLIPKART-STYLE ELECTRICAL LISTING PAGE */}
          <Route
            path="/electrical"
            element={
              <ElectricalListingPage
                onAddToCart={handleAddToCart}
                onUpdateQuantity={handleUpdateCartQuantity}
                cartItems={cartItems}
                onOpenCart={handleOpenCart}
                searchQuery={searchQuery}
                onSearchChange={handleSearchChange}
                products={products}
              />
            }
          />

          {/* FLIPKART-STYLE PRODUCT DETAIL PAGES */}
          <Route
            path="/electrical/product/:id"
            element={
              <ProductDetailPage
                onAddToCart={handleAddToCart}
                cartItems={cartItems}
                onOpenCart={handleOpenCart}
                userProfile={userProfile}
                onOpenAuth={() => navigate(buildLoginRedirectUrl(location.pathname + location.search))}
                currentArea={currentArea}
                activeAddress={activeSavedAddress}
              />
            }
          />
          <Route
            path="/construction/product/:id"
            element={
              <ProductDetailPage
                onAddToCart={handleAddToCart}
                cartItems={cartItems}
                onOpenCart={handleOpenCart}
                userProfile={userProfile}
                onOpenAuth={() => navigate(buildLoginRedirectUrl(location.pathname + location.search))}
                currentArea={currentArea}
                activeAddress={activeSavedAddress}
              />
            }
          />
          <Route
            path="/product/:id"
            element={
              <ProductDetailPage
                onAddToCart={handleAddToCart}
                cartItems={cartItems}
                onOpenCart={handleOpenCart}
                userProfile={userProfile}
                onOpenAuth={() => navigate(buildLoginRedirectUrl(location.pathname + location.search))}
                currentArea={currentArea}
                activeAddress={activeSavedAddress}
              />
            }
          />

          {/* DEDICATED CONSTRUCTION MATERIALS PAGE */}
          <Route
            path="/construction"
            element={
              <ConstructionPage
                onAddToCart={handleAddToCart}
                onUpdateQuantity={handleUpdateCartQuantity}
                cartItems={cartItems}
                onOpenCart={handleOpenCart}
                searchQuery={searchQuery}
                onSearchChange={handleSearchChange}
                products={products}
                onOpenProductQuickView={handleOpenQuickView}
              />
            }
          />

          {/* CART VIEW */}
          <Route
            path="/cart"
            element={
              <CartView
                items={cartItems}
                onUpdateQuantity={handleUpdateCartQuantity}
                onUpdateItemColor={handleUpdateItemColor}
                onRemoveItem={handleRemoveCartItem}
                onClearCart={handleClearCart}
                currentArea={currentArea}
                activeAddress={activeSavedAddress}
                savedAddresses={savedAddresses}
                onOpenLocationModal={() => setIsLocationModalOpen(true)}
                userPhone={userPhone}
                userProfile={userProfile}
                onOpenAuth={() => navigate(buildLoginRedirectUrl('/cart'))}
                onAddToCart={handleAddToCart}
                onOrderPlaced={(newOrder) => {
                  const confirmedId =
                    newOrder?.id || newOrder?.orderId || newOrder?.order_id;
                  if (confirmedId) {
                    navigate('/orders');
                  }
                }}
                onContinueShopping={() => navigate('/electrical')}
              />
            }
          />

          {/* PROFILE VIEW */}
          <Route
            path="/profile"
            element={
              isAuthenticated ? (
                <ProfileView
                  userProfile={userProfile}
                  orders={orders}
                  savedAddresses={savedAddresses}
                  allProducts={products}
                  onBack={() => {
                    navigate('/');
                  }}
                  onOpenLocationModal={() => {
                    setAddressToEdit(null);
                    setIsLocationModalOpen(true);
                  }}
                  onEditAddress={(addr) => {
                    setAddressToEdit(addr);
                    setIsLocationModalOpen(true);
                  }}
                  onSelectAddress={(addr) => {
                    setActiveSavedAddress(addr);
                    setCurrentArea(addr.area);
                  }}
                  onAddToCart={handleAddToCart}
                  onReorder={(reorderItems) => {
                    reorderItems.forEach((item) => {
                      handleAddToCart(item.product);
                    });
                    navigate('/cart');
                  }}
                  onOpenShop={() => navigate('/electrical')}
                  onOpenServices={() => navigate('/electrical')}
                  onProfileUpdated={(updated) => {
                    if (isLoggingOutRef.current || isUserLoggingOut() || !activeUserIdRef.current) return;
                    setUserProfile((prev) =>
                      mergeStableUserProfile(prev, {
                        ...updated,
                        id: updated.id || activeUserIdRef.current || prev?.id || ''
                      })
                    );
                    if (updated.phone) {
                      const stablePhone = normalizeStablePhone(cleanPhoneAutofill(updated.phone));
                      if (stablePhone) setUserPhone((prev) => (prev === stablePhone ? prev : stablePhone));
                    }
                    if (updated.name) {
                      setUserName((prev) => (prev === updated.name ? prev : updated.name));
                    }
                  }}
                  onLogout={handleLogout}
                />
              ) : (
                <Navigate to="/login?redirect=/profile" replace />
              )
            }
          />

          {/* GUEST MENU VIEW (Logged-out only; authenticated users redirect cleanly to /profile) */}
          <Route
            path="/menu"
            element={
              shouldRedirectGuestMenuToProfile(isAuthenticated) ? (
                <Navigate to="/profile" replace />
              ) : (
                <GuestMenuView
                  onBack={() => navigateBackSafely(navigate, '/')}
                  onSignIn={() => navigate('/login')}
                />
              )
            }
          />

          {/* TECHNICIANS & FIELD SPECIALISTS ROUTES */}
          <Route
            path="/technicians"
            element={
              <TechniciansPage
                searchQuery={searchQuery}
                onSearchChange={handleSearchChange}
              />
            }
          />
          <Route
            path="/technicians/:id"
            element={<TechnicianDetailPage />}
          />

          {/* REDIRECT LEGACY WIRING ROUTES TO ELECTRICAL */}
          <Route path="/services" element={<Navigate to="/electrical" replace />} />
          <Route path="/wiring" element={<Navigate to="/electrical" replace />} />

          {/* ORDERS VIEW */}
          <Route
            path="/orders"
            element={
              isAuthenticated ? (
                <OrderHistoryView
                  orders={orders}
                  userProfile={userProfile}
                  onOpenShop={() => navigate('/electrical')}
                  onRefresh={handleRefreshAll}
                />
              ) : (
                <Navigate to="/login?redirect=/orders" replace />
              )
            }
          />

          {/* DEDICATED LIVE ORDER TRACKING PAGE */}
          <Route
            path="/live-order"
            element={
              isAuthenticated ? (
                <LiveOrderPage
                  order={activeLiveOrder}
                  orders={orders}
                  userProfile={userProfile}
                  onBack={() => {
                    if (window.history.length > 1) {
                      navigate(-1);
                    } else {
                      navigate('/orders');
                    }
                  }}
                />
              ) : (
                <Navigate to="/login?redirect=/orders" replace />
              )
            }
          />
          <Route
            path="/live-order/:orderId"
            element={
              isAuthenticated ? (
                <LiveOrderPage
                  orders={orders}
                  userProfile={userProfile}
                  onBack={() => {
                    if (window.history.length > 1) {
                      navigate(-1);
                    } else {
                      navigate('/orders');
                    }
                  }}
                />
              ) : (
                <Navigate to="/login?redirect=/orders" replace />
              )
            }
          />
          <Route path="/orders/live" element={<Navigate to="/live-order" replace />} />
          <Route path="/track-order" element={<Navigate to="/live-order" replace />} />

          {/* LEGAL & COMPANY VIEWS */}
          <Route path="/about" element={<LegalView onBack={() => navigate('/')} type="about" />} />
          <Route path="/about-us" element={<LegalView onBack={() => navigate('/')} type="about" />} />
          <Route
            path="/faqs"
            element={
              <LegalView
                onBack={() => {
                  if (typeof window !== 'undefined' && window.history.state && window.history.state.idx > 0) {
                    navigate(-1);
                  } else {
                    navigate(isAuthenticated ? '/profile' : '/');
                  }
                }}
                type="faqs"
              />
            }
          />
          <Route
            path="/faq"
            element={
              <LegalView
                onBack={() => {
                  if (typeof window !== 'undefined' && window.history.state && window.history.state.idx > 0) {
                    navigate(-1);
                  } else {
                    navigate(isAuthenticated ? '/profile' : '/');
                  }
                }}
                type="faqs"
              />
            }
          />
          {/* SHIPPING, RETURN & REFUND ROUTES (Direct URL & Profile Navigation) */}
          <Route
            path="/shipping"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="shipping"
              />
            }
          />
          <Route
            path="/shipping-policy"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="shipping"
              />
            }
          />
          <Route
            path="/shipping-and-return-policy"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="shipping"
              />
            }
          />
          <Route
            path="/return"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="return"
              />
            }
          />
          <Route
            path="/return-policy"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="return"
              />
            }
          />
          <Route
            path="/returns"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="return"
              />
            }
          />
          <Route
            path="/refund"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="refund"
              />
            }
          />
          <Route
            path="/refund-policy"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="refund"
              />
            }
          />
          <Route
            path="/refunds"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="refund"
              />
            }
          />
          <Route
            path="/privacy"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="privacy"
              />
            }
          />
          <Route
            path="/privacy-policy"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="privacy"
              />
            }
          />
          <Route
            path="/terms"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="terms"
              />
            }
          />
          <Route
            path="/terms-of-service"
            element={
              <LegalView
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
                type="terms"
              />
            }
          />

          {/* Account & Data Deletion Portal (Google Play Policy Compliant) */}
          <Route
            path="/delete"
            element={
              <AccountDeletionPage
                userProfile={userProfile}
                orders={orders}
                onOpenAuth={() => navigate('/login')}
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
              />
            }
          />
          <Route
            path="/account-deletion"
            element={
              <AccountDeletionPage
                userProfile={userProfile}
                orders={orders}
                onOpenAuth={() => navigate('/login')}
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
              />
            }
          />

          {/* HOW TO USE APP USER GUIDE */}
          <Route
            path="/how-to-use"
            element={
              <HowToUseAppPage
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
              />
            }
          />
          <Route
            path="/guide"
            element={
              <HowToUseAppPage
                onBack={() => navigateBackSafely(navigate, isAuthenticated ? '/profile' : '/')}
              />
            }
          />

          {/* SITEMAP & DIRECTORY */}
          <Route path="/sitemap" element={<SitemapPage />} />

          {/* GEO ENTITY, APP, SERVICE AREAS & CONTACT ROUTES */}
          <Route path="/app" element={<SmartRunAppPage />} />
          <Route path="/download" element={<Navigate to="/app" replace />} />
          <Route path="/delivery-areas" element={<DeliveryAreasPage />} />
          <Route path="/service-areas" element={<Navigate to="/delivery-areas" replace />} />
          <Route path="/contact" element={<ContactSupportPage />} />
          <Route path="/contact-us" element={<Navigate to="/contact" replace />} />
          <Route path="/support" element={<Navigate to="/contact" replace />} />

          {/* PASSWORD RESET */}
          <Route path="/reset-password" element={<ResetPassword onOpenAuth={() => navigate('/login')} />} />

          {/* AUTH ROUTES */}
          <Route
            path="/login"
            element={
              !isAuthenticated || isLoggingOut || isLoggingOutRef.current ? (
                <LoginPage onAuthSuccess={handleAuthSuccess} />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route
            path="/auth"
            element={<Navigate to="/login" replace />}
          />
          <Route
            path="/personal-info"
            element={
              <PersonalInfoPage
                initialPhone={userPhone || userProfile?.phone || ''}
                initialName={userName && userName !== 'Customer' ? userName : ''}
                initialEmail={userProfile?.email || ''}
                initialDob={userProfile?.dob || ''}
                isPhoneVerified={Boolean(userPhone || userProfile?.phone)}
                onSuccess={(phone, name, email, userObj) => {
                  handleAuthSuccess(phone, name, email, userObj);
                  navigate('/', { replace: true });
                }}
                onBack={() => {
                  if (typeof window !== 'undefined' && window.history.state && window.history.state.idx > 0) {
                    navigate(-1);
                  } else {
                    navigate('/');
                  }
                }}
              />
            }
          />

          {/* HOME / DEFAULT ROUTE - MODERN WHOLESALE B2B & B2C HOME */}
          <Route
            path="/"
            element={
              <HomePage
                products={products}
                onAddToCart={handleAddToCart}
                onUpdateQuantity={handleUpdateCartQuantity}
                cartItems={cartItems}
                onRefresh={handleRefreshAll}
                onNavigateCategory={handleNavigateHomeCategory}
                onOpenProductQuickView={handleOpenQuickView}
              />
            }
          />

          {/* Canonical Parent Path Alias Redirects */}
          <Route path="/electrical-materials" element={<Navigate to="/electrical" replace />} />
          <Route path="/electricals" element={<Navigate to="/electrical" replace />} />
          <Route path="/construction-materials" element={<Navigate to="/construction" replace />} />
          <Route path="/constructionn" element={<Navigate to="/construction" replace />} />
          <Route path="/kolkata-delivery" element={<Navigate to="/delivery-areas" replace />} />

          {/* READ-ONLY ADMIN AUDIT LOGS */}
          <Route path="/admin/audit-logs" element={<AdminAuditLogsPage />} />

          {/* Dedicated 404 Page (Eliminates Soft 404 redirect to /) */}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </Suspense>
      </main>

      {/* Floating Liquid Glass Bottom Navigation (Visible on discovery & catalog views: Home, Electrical, Construction, Technicians, and Wiring/Services) */}
      {(location.pathname === '/' ||
        location.pathname === '/electrical' ||
        location.pathname === '/construction' ||
        location.pathname === '/technicians' ||
        location.pathname === '/services' ||
        location.pathname.startsWith('/services')) &&
        !selectedProductQuickView && (
        <FloatingBottomNav
          activeTab={activeTab}
          activeCategory={activeCategory}
          onTabChange={handleTabChange}
          onSelectCategory={handleCategorySelect}
          cartCount={cartCount}
          cartTotal={cartTotal}
          onOpenCart={handleOpenCart}
        />
      )}

      {/* Lazy Modals & Slide-Overs (only downloaded when opened) */}
      <Suspense fallback={null}>
        {isInstallModalOpen && (
          <InstallAppModal
            isOpen={isInstallModalOpen}
            onClose={() => setIsInstallModalOpen(false)}
          />
        )}

        {isDeviceLocationPromptOpen &&
          !isLocationPromptSuppressedRoute(location.pathname) && (
          <DeviceLocationPromptModal
            isOpen={isDeviceLocationPromptOpen}
            onClose={() => {
              setIsDeviceLocationPromptOpen(false);
              try {
                sessionStorage.setItem('smartrun_location_prompt_dismissed', 'true');
              } catch {}
            }}
            isLoggedIn={isAuthenticated}
            savedAddresses={isAuthenticated ? savedAddresses : []}
            currentArea={currentArea}
            activeAddress={activeSavedAddress}
            onSelectArea={(area, addr) => {
              setCurrentArea(area);
              try {
                safeSetItem('smartrun_selected_area', JSON.stringify(area));
                if (area?.pincode) {
                  safeSetItem('smartrun_user_pincode', area.pincode);
                }
                sessionStorage.setItem('smartrun_location_prompt_dismissed', 'true');
              } catch (e) {}
              if (addr) {
                setActiveSavedAddress(addr);
              } else {
                setActiveSavedAddress(null);
              }
              setIsDeviceLocationPromptOpen(false);
            }}
            onOpenManualSearch={() => {
              try {
                sessionStorage.setItem('smartrun_location_prompt_dismissed', 'true');
              } catch {}
              setIsDeviceLocationPromptOpen(false);
              setIsLocationModalOpen(true);
            }}
          />
        )}

        {isLocationModalOpen && (
          <LocationModal
            isOpen={isLocationModalOpen}
            onClose={() => {
              setIsLocationModalOpen(false);
              setAddressToEdit(null);
            }}
            savedAddresses={savedAddresses}
            currentArea={currentArea}
            activeAddress={activeSavedAddress}
            initialAddressToEdit={addressToEdit}
            userProfile={userProfile}
            userPhone={userPhone}
            onSelectArea={(area, addr) => {
              setCurrentArea(area);
              try {
                safeSetItem('smartrun_selected_area', JSON.stringify(area));
                if (area?.pincode) {
                  safeSetItem('smartrun_user_pincode', area.pincode);
                }
              } catch (e) {}
              if (addr) {
                setActiveSavedAddress(addr);
              } else {
                setActiveSavedAddress(null);
              }
              setAddressToEdit(null);
            }}
          />
        )}

        {Boolean(selectedProductQuickView) && (
          <ProductDetailModal
            product={selectedProductQuickView}
            onClose={() => setSelectedProductQuickView(null)}
            quantityInCart={
              selectedProductQuickView
                ? cartItems
                    .filter((i) => String(i.product.id) === String(selectedProductQuickView.id))
                    .reduce((acc, it) => acc + it.quantity, 0)
                : 0
            }
            onAddToCart={handleAddToCart}
            onUpdateQuantity={handleUpdateCartQuantity}
            onOpenAuth={() => navigate(buildLoginRedirectUrl(location.pathname + location.search))}
            currentArea={currentArea}
            activeAddress={activeSavedAddress}
          />
        )}

        {isAiAssistantOpen && (
          <MapsGroundingAssistant
            isOpen={isAiAssistantOpen}
            onClose={() => setIsAiAssistantOpen(false)}
            currentArea={currentArea}
          />
        )}

        {isAddProductOpen && (
          <AddProductModal
            isOpen={isAddProductOpen}
            onClose={() => setIsAddProductOpen(false)}
            onProductAdded={(newProduct) => {
              showToast(`Product "${newProduct.name || 'Item'}" published successfully!`);
              // Trigger catalog refresh
              fetchProductsFromSupabase({ forceRefresh: true })
                .then((fresh) => {
                  if (Array.isArray(fresh) && fresh.length > 0) {
                    setProducts(fresh);
                  }
                })
                .catch(() => {});
            }}
          />
        )}

        {/* Legacy/Fallback Live Order Handler (Safely redirects to dedicated page across all devices) */}
        {isLiveOrderModalOpen && (
          <LiveOrderDetailsModal
            isOpen={isLiveOrderModalOpen}
            order={activeLiveOrder}
            onClose={() => setIsLiveOrderModalOpen(false)}
          />
        )}
      </Suspense>

      {/* Zomato-style Floating Map Route Circle Button for Current Active Order (Navigates directly to dedicated live order page, hidden on profile tab, all pages opened from profile buttons, cart page, product details, and live-order pages) */}
      {!isProfileOrSubpage(location.pathname) && activeTab !== 'cart' && activeTab !== 'profile' && (
        <FloatingLiveOrderButton
          order={activeLiveOrder}
          onClick={handleOpenLiveOrder}
        />
      )}

      {/* Native Android Google Play Flexible In-App Update Progress & One-Tap Restart Snackbar */}
      <NativeAppUpdateBanner />

    </div>
    </MotionConfig>
  );
}
