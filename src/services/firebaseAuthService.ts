import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  PhoneAuthProvider,
  signInWithCredential,
  ConfirmationResult,
  signOut as firebaseSignOut,
  User as FirebaseUser
} from 'firebase/auth';
import { supabase } from '../lib/supabaseClient';
import { UserProfile } from '../types';
import {
  getUserScopeKeyFromUser,
  setActiveUserScope,
  getSavedUserProfile,
  saveUserProfile,
  fetchUserProfileFromSupabase,
  cleanPhoneAutofill,
  safeGetItem,
  safeSetItem
} from './supabaseService';
import firebaseConfig from '../../firebase-applet-config.json';
import { apiUrl } from '../lib/apiBase';
import { Capacitor } from '@capacitor/core';
import { sanitizeCustomerName } from '../utils/nameHelper';
import {
  PRODUCTION_FIREBASE_AUTH_DOMAIN,
  resolveFirebaseAuthDomainForEnv,
  shouldAllowFallbackFirebaseAuthDomain,
  buildRecaptchaSlotId,
  isRecaptchaAlreadyRenderedError,
  normalizeNativeFirebaseAuthError,
  parseIndianMobileNumber,
  isExpiredOtpErrorCode,
  isRateLimitErrorCode,
  RATE_LIMIT_ERROR_MESSAGE,
  OTP_TIMEOUT_HINT,
  DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID,
  DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID,
  resolveRecaptchaContainerId,
  isRecentFirebasePhoneProofValid,
  isFreshFirebaseUserForOtpFlow,
  resolveVerifyOtpStrategy,
  type RecaptchaDisplayMode,
  type RecaptchaWidgetStatus
} from '../utils/firebaseAuthDomain';
import {
  getNativePendingPhoneVerification,
  clearNativePendingPhoneVerification
} from '../utils/otpAutofill';
import {
  durableGetItem,
  durableGetItemAsync,
  durableSetItem,
  durableRemoveItem
} from '../lib/durableStorage';
import {
  NATIVE_PENDING_PHONE_OTP_STORAGE_KEY,
  NATIVE_PENDING_PHONE_OTP_TTL_MS,
  createPendingOtpSessionStore,
  isPendingNativeOtpSessionExpired,
  resolveNativePhoneAuthErrorMessage,
  logNativeOtpBreadcrumb,
  type PersistedNativeOtpSession
} from '../utils/nativePhoneOtpResilience';
import { getAuthHeaders, setServerAuthToken } from './serverAuthService';

export { sanitizeCustomerName };

function resolveFirebaseAuthDomain(): string {
  const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : ((process as any)?.env || {});
  return resolveFirebaseAuthDomainForEnv({
    configuredDomain: String(env.VITE_FIREBASE_AUTH_DOMAIN || '').trim(),
    isNativePlatform: Capacitor.isNativePlatform(),
    windowHostname: typeof window !== 'undefined' ? window.location.hostname : '',
    fallbackAuthDomain: firebaseConfig.authDomain,
  });
}

const resolvedFirebaseConfig = {
  ...firebaseConfig,
  authDomain: resolveFirebaseAuthDomain(),
};

// Initialize Firebase App singleton
export const firebaseApp = !getApps().length ? initializeApp(resolvedFirebaseConfig) : getApp();
export const firebaseAuth = getAuth(firebaseApp);

// Lazy fallback Firebase Auth bound to default project authDomain in case custom domain
// (smartrun.in / www.smartrun.in) is temporarily blocked by Firebase Authorized Domains.
let fallbackFirebaseAuth: ReturnType<typeof getAuth> | null = null;
function getFallbackFirebaseAuth(): ReturnType<typeof getAuth> {
  if (fallbackFirebaseAuth) return fallbackFirebaseAuth;
  const fallbackName = 'smartrun-firebase-fallback';
  const existing = getApps().find((a) => a.name === fallbackName);
  const app = existing || initializeApp(firebaseConfig, fallbackName);
  fallbackFirebaseAuth = getAuth(app);
  return fallbackFirebaseAuth;
}

// Global reference to active ConfirmationResult for multi-step verification
let activeConfirmationResult: ConfirmationResult | null = null;
let activeWebVerificationId: string | null = null;
let activeWebAuthInstanceKind: 'primary' | 'fallback' = 'primary';
let activeRecaptchaVerifier: RecaptchaVerifier | null = null;
let activeRecaptchaAuthInstance: ReturnType<typeof getAuth> | null = null;
let activeRecaptchaRenderPromise: Promise<number> | null = null;
let activeRecaptchaConsumed = false;
let activeRecaptchaHostId = DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID;
let activeRecaptchaSize: 'invisible' | 'normal' = 'invisible';
let activeRecaptchaVerified = false;
let recaptchaSlotSeq = 0;
let recaptchaRenderSeq = 0;
let activeSendRequestSeq = 0;
let activeOtpFlowStartedAt = 0;
let lastSentPhoneNumber: string | null = null;
let activeNativeVerificationId: string | null = null;
let activeNativeCompletedSub: { remove?: () => Promise<void> | void } | null = null;
let activeNativeCodeSentSub: { remove?: () => Promise<void> | void } | null = null;
let activeNativeFailedSub: { remove?: () => Promise<void> | void } | null = null;
let activeNativeCompletedTimeoutId: ReturnType<typeof setTimeout> | null = null;

interface VerifiedFirebasePhoneProof {
  phone: string;
  firebaseUser?: FirebaseUser;
  firebaseIdToken?: string;
  verifiedAt: number;
}

let lastVerifiedFirebasePhoneProof: VerifiedFirebasePhoneProof | null = null;
let inFlightNativeVerificationPromise: Promise<VerifyFirebaseOtpResult> | null = null;
let inFlightNativeVerificationPhone: string | null = null;

function clearNativePhoneListeners(): void {
  if (activeNativeCompletedTimeoutId) {
    clearTimeout(activeNativeCompletedTimeoutId);
    activeNativeCompletedTimeoutId = null;
  }
  try {
    activeNativeCompletedSub?.remove?.();
  } catch {}
  try {
    activeNativeCodeSentSub?.remove?.();
  } catch {}
  try {
    activeNativeFailedSub?.remove?.();
  } catch {}
  activeNativeCompletedSub = null;
  activeNativeCodeSentSub = null;
  activeNativeFailedSub = null;
}

const PENDING_PHONE_OTP_STORAGE_KEY = NATIVE_PENDING_PHONE_OTP_STORAGE_KEY;
const PENDING_PHONE_OTP_TTL_MS = NATIVE_PENDING_PHONE_OTP_TTL_MS; // 10 minutes

const pendingOtpDurableStore = createPendingOtpSessionStore(
  {
    getItem: durableGetItem,
    getItemAsync: durableGetItemAsync,
    setItem: durableSetItem,
    removeItem: durableRemoveItem
  },
  PENDING_PHONE_OTP_STORAGE_KEY,
  PENDING_PHONE_OTP_TTL_MS
);

export interface PendingPhoneOtpSession {
  phone10?: string;
  sentAt?: number;
  phone: string; // E.164 (+91XXXXXXXXXX)
  provider: 'firebase';
  channel?: 'native' | 'web';
  authInstance?: 'primary' | 'fallback';
  purpose?: 'login' | 'profile_update';
  verificationId?: string;
  createdAt: number;
}

export function savePendingPhoneOtpSession(session: PendingPhoneOtpSession): void {
  try {
    if (!session?.phone && !session?.phone10) return;
    if (!session.verificationId) return;
    const sentAt = Number(session.sentAt ?? session.createdAt) || Date.now();
    pendingOtpDurableStore.save(
      {
        phone10: session.phone10,
        phone: session.phone,
        verificationId: session.verificationId,
        sentAt,
        createdAt: sentAt,
        provider: 'firebase',
        channel: session.channel || (Capacitor.isNativePlatform() ? 'native' : 'web'),
        authInstance: session.authInstance,
        purpose: session.purpose || 'login'
      },
      sentAt
    );
  } catch {}
}

export function clearPendingPhoneOtpSession(options?: { keepVerifiedProof?: boolean }): void {
  activeNativeVerificationId = null;
  activeWebVerificationId = null;
  if (!options?.keepVerifiedProof) {
    lastVerifiedFirebasePhoneProof = null;
  }
  pendingOtpDurableStore.clear();
  clearNativePendingPhoneVerification();
}

function hydrateInMemoryPendingOtpState(
  session: PersistedNativeOtpSession,
  isNative: boolean
): PersistedNativeOtpSession {
  lastSentPhoneNumber = session.phone;
  if (!activeOtpFlowStartedAt && session.sentAt) {
    activeOtpFlowStartedAt = session.sentAt;
  }
  if (isNative && session.channel !== 'web') {
    activeNativeVerificationId = session.verificationId;
  } else if (!isNative) {
    activeWebVerificationId = session.verificationId;
    activeWebAuthInstanceKind = session.authInstance === 'fallback' ? 'fallback' : 'primary';
  }
  return session;
}

function readNativeSharedPrefsPendingSession(): PersistedNativeOtpSession | null {
  if (!Capacitor.isNativePlatform()) return null;
  const nativePending = getNativePendingPhoneVerification();
  if (!nativePending?.verificationId) return null;

  const sentAt = Number(nativePending.timestamp) || 0;
  if (isPendingNativeOtpSessionExpired(sentAt, Date.now(), PENDING_PHONE_OTP_TTL_MS)) {
    clearNativePendingPhoneVerification();
    return null;
  }

  const parsedPhone = parseIndianMobileNumber(nativePending.phone || '');
  if (!parsedPhone.valid) return null;

  const session: PersistedNativeOtpSession = {
    phone10: parsedPhone.clean10,
    verificationId: nativePending.verificationId,
    sentAt,
    phone: parsedPhone.e164,
    provider: 'firebase',
    channel: 'native',
    purpose: 'login',
    createdAt: sentAt
  };
  return hydrateInMemoryPendingOtpState(session, true);
}

export function getPendingPhoneOtpSession(): PersistedNativeOtpSession | null {
  const isNative = Capacitor.isNativePlatform();

  // 1. Check durableStorage (memory cache + localStorage synced with Capacitor Preferences)
  const stored = pendingOtpDurableStore.readSync();
  if (stored) {
    return hydrateInMemoryPendingOtpState(stored, isNative);
  }

  // 2. Fallback to native Android SharedPreferences bridge if present
  if (isNative) {
    const nativeSession = readNativeSharedPrefsPendingSession();
    if (nativeSession) return nativeSession;
  }

  return null;
}

export async function getPendingPhoneOtpSessionAsync(): Promise<PersistedNativeOtpSession | null> {
  const isNative = Capacitor.isNativePlatform();

  // 1. Async read from durableStorage (checks memory/localStorage, then Capacitor Preferences)
  const stored = await pendingOtpDurableStore.readAsync();
  if (stored) {
    return hydrateInMemoryPendingOtpState(stored, isNative);
  }

  // 2. Fallback to native Android SharedPreferences bridge if present
  if (isNative) {
    const nativeSession = readNativeSharedPrefsPendingSession();
    if (nativeSession) return nativeSession;
  }

  return null;
}

/**
 * Format any Indian phone number into strict E.164 (+91XXXXXXXXXX)
 */
export function formatToE164Phone(rawPhone: string): string {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';

  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+91${digits.slice(1)}`;
  }
  return `+91${digits.slice(-10)}`;
}


/**
 * Detailed diagnostic breakdown for Firebase Phone Auth errors
 */
export interface FirebaseDiagnostic {
  code: string;
  userMessage: string;
  technicalCause: string;
  resolution: string;
}

export function formatFirebasePhoneError(err: any): FirebaseDiagnostic {
  const normalized = normalizeNativeFirebaseAuthError(err);
  const code = normalized.code;
  const rawMsg = normalized.message;
  const currentHost =
    Capacitor.isNativePlatform()
      ? PRODUCTION_FIREBASE_AUTH_DOMAIN
      : (typeof window !== 'undefined' ? window.location.hostname : PRODUCTION_FIREBASE_AUTH_DOMAIN);

  // Check specifically for Hostname match not found
  if (rawMsg.toLowerCase().includes('hostname match not found')) {
    const isLocal = currentHost === 'localhost' || currentHost === '127.0.0.1';
    return {
      code: 'auth/unauthorized-domain',
      userMessage: isLocal
        ? `Firebase Web reCAPTCHA does not authorize "${currentHost}". On Android, native Play Integrity verification is used; on web, please sign in via https://www.smartrun.in.`
        : `Firebase Error: Hostname match not found for "${currentHost}".`,
      technicalCause: `The current domain "${currentHost}" is not added in Firebase Authorized Domains.`,
      resolution: `Go to Firebase Console -> Authentication -> Settings tab -> Authorized domains, and click "Add domain" to add "${currentHost}".`
    };
  }

  switch (code) {
    case 'auth/unauthorized-domain':
      return {
        code,
        userMessage: `Firebase Error (auth/unauthorized-domain): The domain "${currentHost}" is not added in Firebase Authorized Domains.`,
        technicalCause: 'Google reCAPTCHA verification blocked this origin.',
        resolution: `Go to Firebase Console -> Authentication -> Settings -> Authorized domains -> Click "Add domain" and add: "${currentHost}".`
      };

    case 'auth/operation-not-allowed':
      return {
        code,
        userMessage: 'Firebase Error (auth/operation-not-allowed): Phone sign-in provider or SMS region is disabled in Firebase Console.',
        technicalCause: 'The Phone sign-in method or India (+91) SMS region is not enabled.',
        resolution: 'Go to Firebase Console -> Authentication -> Sign-in method -> Phone -> Enable Phone & allow India (+91).'
      };

    case 'auth/missing-client-identifier': {
      const nativeAuthMsg = resolveNativePhoneAuthErrorMessage(code, Capacitor.isNativePlatform());
      return {
        code,
        userMessage:
          nativeAuthMsg ||
          'Unable to verify Android app identity with Firebase (Play Integrity & reCAPTCHA check failed). For sideloaded APKs, ensure Chrome is enabled, upload keystore SHA-1 & SHA-256 are registered in Firebase Console with a fresh google-services.json, or install via Play Internal Testing.',
        technicalCause:
          rawMsg || 'Play Integrity verification failed (expected on sideloaded APKs outside Google Play) and the Chrome Custom Tab reCAPTCHA fallback did not complete.',
        resolution:
          '1. Register your exact signing keystore SHA-1 & SHA-256 in Firebase Console -> Project Settings -> Android app (in.smartrun.app) and download a fresh google-services.json.\n2. Ensure Chrome Custom Tabs are enabled and /__/auth/* is not intercepted by App Links.\n3. For silent Play Integrity verification, install via Google Play Internal Testing.'
      };
    }

    case 'auth/invalid-app-credential':
    case 'auth/app-not-authorized': {
      const nativeAuthMsg = resolveNativePhoneAuthErrorMessage(code, Capacitor.isNativePlatform());
      return {
        code,
        userMessage:
          nativeAuthMsg ||
          `Firebase Error (${code}): App credentials or reCAPTCHA check failed for "${currentHost}".`,
        technicalCause: 'reCAPTCHA token or Android Play Integrity / SHA-256 certificate is missing or invalid.',
        resolution: `1. Ensure "${currentHost}" is in Firebase Authorized Domains.\n2. On Android, add your debug & release SHA-1 and SHA-256 fingerprints in Firebase Project Settings -> Your Apps (in.smartrun.app).`
      };
    }

    case 'auth/captcha-check-failed':
      return {
        code,
        userMessage: `Firebase Error (auth/captcha-check-failed): reCAPTCHA check failed for "${currentHost}".`,
        technicalCause: 'The reCAPTCHA challenge was cancelled, timed out, or the domain is not authorized.',
        resolution: `Ensure "${currentHost}" is listed in Firebase Console -> Authentication -> Settings -> Authorized domains and retry.`
      };

    case 'auth/invalid-verification-code':
      return {
        code,
        userMessage: 'Invalid 6-digit verification code. Please check and try again.',
        technicalCause: 'The entered OTP did not match the Firebase verification session.',
        resolution: 'Re-enter the 6-digit OTP from the latest SMS.'
      };

    case 'auth/code-expired':
    case 'auth/session-expired':
      return {
        code,
        userMessage: 'Verification code has expired. Please request a new OTP code.',
        technicalCause: 'The Firebase verification session timed out before confirmation.',
        resolution: 'Tap Resend OTP to receive a fresh 6-digit code.'
      };

    case 'auth/network-request-failed':
      return {
        code,
        userMessage: 'Network error while contacting verification service. Please check your internet connection and try again.',
        technicalCause: 'Device could not reach Firebase Auth or https://www.smartrun.in.',
        resolution: 'Check mobile data / Wi-Fi connectivity and retry.'
      };

    case 'auth/quota-exceeded':
      return {
        code,
        userMessage: RATE_LIMIT_ERROR_MESSAGE,
        technicalCause: 'Identity Platform SMS quota limit reached for the current billing cycle.',
        resolution: 'In Google Cloud Console -> Identity Platform -> Settings -> Quotas, check daily SMS quota. Or add Test Phone Numbers in Firebase Console.'
      };

    case 'auth/too-many-requests':
      return {
        code,
        userMessage: RATE_LIMIT_ERROR_MESSAGE,
        technicalCause:
          rawMsg || 'Firebase anti-abuse rate limit was triggered for this device or phone number (failed Play Integrity / reCAPTCHA attempts also count toward this block even if no SMS was sent).',
        resolution:
          'Wait 15-30 minutes before retrying this number/device, or sign in with Google.'
      };

    case 'auth/invalid-phone-number':
      return {
        code,
        userMessage: 'Please enter a valid 10-digit mobile number.',
        technicalCause: 'Phone number did not match standard 10-digit format.',
        resolution: 'Enter 10 numeric digits (e.g. 9876543210).'
      };

    case 'auth/missing-phone-number':
      return {
        code,
        userMessage: 'Please enter your 10-digit mobile number.',
        technicalCause: 'Empty phone number supplied.',
        resolution: 'Enter your 10-digit mobile number.'
      };

    default: {
      if (rawMsg.toLowerCase().includes('sms region') || rawMsg.toLowerCase().includes('blocked') || rawMsg.toLowerCase().includes('region')) {
        return {
          code: code || 'auth/sms-region-blocked',
          userMessage: 'Firebase Error: India (+91) SMS delivery is restricted by Firebase SMS Region Policy.',
          technicalCause: 'India (+91) is not in the allowed regions list in Firebase Console.',
          resolution: 'Go to Firebase Console -> Authentication -> Settings -> SMS Region Policy -> Allow India (+91).'
        };
      }
      return {
        code: code || 'auth/unknown',
        userMessage: rawMsg ? `Firebase Phone Auth: ${rawMsg}` : 'Failed to dispatch SMS verification code.',
        technicalCause: rawMsg,
        resolution: 'Check Firebase Console Authentication logs for more details.'
      };
    }
  }
}

/**
 * Clears and resets reCAPTCHA instance and removes any rendered child slot nodes
 * so Google reCAPTCHA never encounters a previously rendered DOM element.
 */
export function resetRecaptchaVerifier(containerId?: string): void {
  const targetHostId = containerId || activeRecaptchaHostId;
  const prevVerifier = activeRecaptchaVerifier;
  activeRecaptchaVerifier = null;
  activeRecaptchaAuthInstance = null;
  activeRecaptchaRenderPromise = null;
  activeRecaptchaConsumed = false;
  activeRecaptchaSize = 'invisible';
  activeRecaptchaVerified = false;
  recaptchaRenderSeq += 1;

  try {
    if (prevVerifier) {
      prevVerifier.clear();
    }
  } catch (err) {
    console.debug('[Firebase Auth] Error clearing recaptcha verifier:', err);
  }

  if (typeof window !== 'undefined') {
    try {
      const hostIdsToClear = new Set<string>([targetHostId]);
      if (!containerId) {
        hostIdsToClear.add(DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID);
        hostIdsToClear.add(DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID);
      }
      hostIdsToClear.forEach((id) => {
        const container = document.getElementById(id);
        if (container) {
          container.replaceChildren();
          if (id === DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID) {
            container.style.display = 'block';
            container.style.visibility = 'visible';
          }
        }
      });
      // Soft-hide any lingering reCAPTCHA challenge wrapper overlays without mutating
      // display or pointerEvents, which Google reCAPTCHA's reused bframe overlay does
      // not restore on subsequent challenges.
      const recaptchaFrames = document.querySelectorAll('iframe[src*="recaptcha"], iframe[title*="recaptcha" i]');
      recaptchaFrames.forEach((frame) => {
        const wrapper = frame.closest('div[style*="z-index"]') as HTMLElement | null;
        if (wrapper && wrapper.parentElement === document.body) {
          wrapper.style.visibility = 'hidden';
          wrapper.style.opacity = '0';
        }
      });
    } catch {}
  }
}

/**
 * Allocates a brand-new virgin child <div> slot inside the host container so
 * grecaptcha.render() NEVER sees a previously rendered DOM node.
 * Supports both hidden ('invisible') and inline visible ('normal') containers.
 */
function createFreshRecaptchaSlot(
  containerId: string,
  size: 'invisible' | 'normal' = 'invisible'
): HTMLDivElement {
  activeRecaptchaHostId = containerId;
  let hostEl = document.getElementById(containerId);
  if (!hostEl) {
    hostEl = document.createElement('div');
    hostEl.id = containerId;
    document.body.appendChild(hostEl);
  }
  hostEl.replaceChildren();

  if (size === 'normal') {
    hostEl.style.position = 'relative';
    hostEl.style.bottom = 'auto';
    hostEl.style.right = 'auto';
    hostEl.style.width = '100%';
    hostEl.style.height = 'auto';
    hostEl.style.overflow = 'visible';
    hostEl.style.opacity = '1';
    hostEl.style.pointerEvents = 'auto';
    hostEl.style.zIndex = '1';
    hostEl.style.display = 'flex';
    hostEl.style.justifyContent = 'center';
    hostEl.style.alignItems = 'center';
    hostEl.style.visibility = 'visible';
  } else {
    hostEl.style.position = 'fixed';
    hostEl.style.bottom = '0';
    hostEl.style.right = '0';
    hostEl.style.width = '0';
    hostEl.style.height = '0';
    hostEl.style.overflow = 'hidden';
    hostEl.style.opacity = '0';
    hostEl.style.pointerEvents = 'none';
    hostEl.style.zIndex = '-1';
    hostEl.style.display = 'block';
    hostEl.style.visibility = 'visible';
  }

  const slotEl = document.createElement('div');
  slotEl.id = buildRecaptchaSlotId(containerId, ++recaptchaSlotSeq);
  slotEl.dataset.recaptchaSlot = 'true';
  slotEl.dataset.recaptchaSize = size;
  hostEl.appendChild(slotEl);
  return slotEl;
}

export interface RecaptchaVerifierOptions {
  size?: 'invisible' | 'normal';
  onVerified?: (token: string) => void;
  onExpired?: () => void;
  onError?: (err: unknown) => void;
}

/**
 * Prepares the RecaptchaVerifier on a fresh virgin child DOM slot (invisible or visible normal box).
 * Never reuses a consumed or previously rendered DOM node, eliminating
 * "reCAPTCHA has already been rendered in this element".
 */
export function getOrCreateRecaptchaVerifier(
  containerId = DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID,
  authInstance: ReturnType<typeof getAuth> = firebaseAuth,
  forceFresh = false,
  options?: RecaptchaVerifierOptions
): RecaptchaVerifier {
  if (typeof window === 'undefined') {
    throw new Error('RecaptchaVerifier requires a browser window environment.');
  }

  const requestedSize: 'invisible' | 'normal' = options?.size || 'invisible';

  if (
    !forceFresh &&
    activeRecaptchaVerifier &&
    !activeRecaptchaConsumed &&
    activeRecaptchaAuthInstance === authInstance &&
    activeRecaptchaHostId === containerId &&
    activeRecaptchaSize === requestedSize
  ) {
    const hostEl = document.getElementById(containerId);
    if (hostEl && hostEl.querySelector('[data-recaptcha-slot="true"]')) {
      return activeRecaptchaVerifier;
    }
  }

  resetRecaptchaVerifier(containerId);
  const slotEl = createFreshRecaptchaSlot(containerId, requestedSize);

  activeRecaptchaAuthInstance = authInstance;
  activeRecaptchaConsumed = false;
  activeRecaptchaSize = requestedSize;
  activeRecaptchaVerified = false;

  const verifier = new RecaptchaVerifier(authInstance, slotEl, {
    size: requestedSize,
    callback: (token: string) => {
      if (activeRecaptchaVerifier !== verifier) return;
      activeRecaptchaVerified = true;
      console.log(`[Firebase Auth] ${requestedSize === 'normal' ? 'Visible' : 'Invisible'} reCAPTCHA verification passed`);
      try {
        options?.onVerified?.(token);
      } catch {}
    },
    'expired-callback': () => {
      if (activeRecaptchaVerifier !== verifier) return;
      activeRecaptchaVerified = false;
      console.warn(`[Firebase Auth] ${requestedSize === 'normal' ? 'Visible' : 'Invisible'} reCAPTCHA expired`);
      try {
        options?.onExpired?.();
      } catch {}
      if (requestedSize === 'invisible') {
        resetRecaptchaVerifier(containerId);
      }
    },
    'error-callback': (err: unknown) => {
      if (activeRecaptchaVerifier !== verifier) return;
      activeRecaptchaVerified = false;
      console.warn(`[Firebase Auth] ${requestedSize === 'normal' ? 'Visible' : 'Invisible'} reCAPTCHA widget error:`, err);
      try {
        options?.onError?.(err);
      } catch {}
    }
  });

  activeRecaptchaVerifier = verifier;
  return verifier;
}

/**
 * Returns true if the inline visible Firebase reCAPTCHA box has been solved and is ready to be consumed.
 */
export function isVisibleRecaptchaVerified(
  containerId = DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID
): boolean {
  return Boolean(
    activeRecaptchaVerifier &&
      !activeRecaptchaConsumed &&
      activeRecaptchaSize === 'normal' &&
      activeRecaptchaHostId === containerId &&
      activeRecaptchaVerified
  );
}

/**
 * Renders the visible inline Firebase reCAPTCHA ("I'm not a robot") box inside the login card
 * while keeping the hidden invisible container intact for instant toggling between modes.
 */
export async function renderVisibleRecaptchaVerifier(
  containerId = DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID,
  callbacks?: {
    onStatusChange?: (status: RecaptchaWidgetStatus, errorMessage?: string) => void;
    onVerified?: (token: string) => void;
    onExpired?: () => void;
  }
): Promise<{ rendered: boolean; error?: string }> {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) {
    return { rendered: false };
  }

  const hostEl = document.getElementById(containerId);
  if (!hostEl) {
    callbacks?.onStatusChange?.('error', 'Captcha container is not mounted yet.');
    return { rendered: false, error: 'Captcha container is not mounted yet.' };
  }

  callbacks?.onStatusChange?.('loading');

  const tryRenderWithAuth = async (authInstance: ReturnType<typeof getAuth>) => {
    const verifier = getOrCreateRecaptchaVerifier(containerId, authInstance, true, {
      size: 'normal',
      onVerified: (token) => {
        if (activeRecaptchaVerifier !== verifier) return;
        callbacks?.onStatusChange?.('verified');
        callbacks?.onVerified?.(token);
      },
      onExpired: () => {
        if (activeRecaptchaVerifier !== verifier) return;
        callbacks?.onStatusChange?.('expired', 'Captcha expired. Please verify again.');
        callbacks?.onExpired?.();
      },
      onError: () => {
        if (activeRecaptchaVerifier !== verifier) return;
        callbacks?.onStatusChange?.('error', 'Unable to verify captcha. Please reload and try again.');
      }
    });
    const seq = recaptchaRenderSeq;

    const renderPromise = verifier.render();
    activeRecaptchaRenderPromise = renderPromise;
    await renderPromise;

    if (activeRecaptchaRenderPromise === renderPromise) {
      activeRecaptchaRenderPromise = null;
    }
    if (seq !== recaptchaRenderSeq || activeRecaptchaVerifier !== verifier) {
      return { rendered: false };
    }

    callbacks?.onStatusChange?.(activeRecaptchaVerified ? 'verified' : 'ready');
    return { rendered: true };
  };

  try {
    return await tryRenderWithAuth(firebaseAuth);
  } catch (primaryErr: unknown) {
    const canFallback = shouldAllowFallbackFirebaseAuthDomain({
      isNativePlatform: Capacitor.isNativePlatform(),
      windowHostname: typeof window !== 'undefined' ? window.location.hostname : '',
    });

    if (canFallback && resolvedFirebaseConfig.authDomain !== firebaseConfig.authDomain) {
      try {
        return await tryRenderWithAuth(getFallbackFirebaseAuth());
      } catch (fallbackErr: unknown) {
        const diag = formatFirebasePhoneError(fallbackErr);
        callbacks?.onStatusChange?.('error', diag.userMessage || 'Unable to load Firebase captcha.');
        return { rendered: false, error: diag.userMessage };
      }
    }

    const diag = formatFirebasePhoneError(primaryErr);
    callbacks?.onStatusChange?.('error', diag.userMessage || 'Unable to load Firebase captcha.');
    return { rendered: false, error: diag.userMessage };
  }
}

/**
 * Pre-warms invisible reCAPTCHA on Web browsers while the user types their mobile number,
 * shaving 2-5 seconds off OTP send latency on mobile networks. No-op on native APK or when
 * the visible captcha box is currently active.
 * Serialized via activeRecaptchaRenderPromise so clicking "Get OTP" never races render().
 */
export function prewarmRecaptchaVerifier(
  containerId = DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID
): void {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
  try {
    if (activeRecaptchaRenderPromise) return;
    if (activeRecaptchaVerifier && !activeRecaptchaConsumed && activeRecaptchaSize === 'normal') {
      return;
    }
    if (
      activeRecaptchaVerifier &&
      !activeRecaptchaConsumed &&
      activeRecaptchaSize === 'invisible' &&
      activeRecaptchaAuthInstance === firebaseAuth
    ) {
      return;
    }
    const verifier = getOrCreateRecaptchaVerifier(containerId, firebaseAuth, true, {
      size: 'invisible'
    });
    const renderPromise = verifier
      .render()
      .catch(() => {
        if (activeRecaptchaVerifier === verifier) {
          resetRecaptchaVerifier(containerId);
        }
        return -1;
      })
      .finally(() => {
        if (activeRecaptchaRenderPromise === renderPromise) {
          activeRecaptchaRenderPromise = null;
        }
      });
    activeRecaptchaRenderPromise = renderPromise;
  } catch {}
}

export interface SendFirebaseOtpResult {
  success: boolean;
  formattedPhone?: string;
  provider?: 'firebase';
  autoVerified?: boolean;
  error?: string;
  isBillingRequired?: boolean;
  isRateLimited?: boolean;
  message?: string;
  diagnostic?: FirebaseDiagnostic;
}

export interface SendFirebaseOtpCallbacks {
  purpose?: 'login' | 'profile_update';
  recaptchaMode?: RecaptchaDisplayMode;
  onAutoFillOtp?: (code: string) => void;
  onNativeVerificationCompleted?: (result: VerifyFirebaseOtpResult) => void;
}

/**
 * Extracts a Firebase ID token from either a Web SDK FirebaseUser or native Capacitor Firebase Auth.
 */
async function resolveFirebaseIdToken(firebaseUser?: FirebaseUser): Promise<string | undefined> {
  try {
    if (firebaseUser && typeof (firebaseUser as any).getIdToken === 'function') {
      const token = await firebaseUser.getIdToken();
      if (token) return token;
    }
  } catch {}
  try {
    if (Capacitor.isNativePlatform()) {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
      const res = await FirebaseAuthentication.getIdToken({ forceRefresh: false }).catch(() => null);
      if (res?.token) return res.token;
      const refreshed = await FirebaseAuthentication.getIdToken({ forceRefresh: true }).catch(() => null);
      if (refreshed?.token) return refreshed.token;
    }
  } catch {}
  return undefined;
}

/**
 * Decodes the unverified JWT auth_time claim (seconds -> ms) purely as a freshness hint
 * alongside Firebase SDK metadata. The server always performs full cryptographic token verification.
 */
function extractJwtAuthTime(token?: string): number | undefined {
  try {
    if (!token || typeof token !== 'string') return undefined;
    const parts = token.split('.');
    if (parts.length < 2) return undefined;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const jsonStr =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(jsonStr);
    if (typeof payload?.auth_time === 'number' && payload.auth_time > 0) {
      return payload.auth_time;
    }
  } catch {}
  return undefined;
}

/**
 * Checks whether Firebase Auth already holds a freshly verified user for the current OTP flow
 * (e.g. Android Play Services instant verification / SMS auto-retrieval completed just before
 * the user tapped Verify Otp).
 */
async function resolveFreshVerifiedFirebaseUser(
  targetPhone: string
): Promise<{ firebaseUser: FirebaseUser; firebaseIdToken: string } | null> {
  if (!activeOtpFlowStartedAt) return null;

  try {
    if (Capacitor.isNativePlatform()) {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
      const currentRes = await FirebaseAuthentication.getCurrentUser().catch(() => null);
      const nativeUser: any = currentRes?.user;
      if (!nativeUser?.phoneNumber) return null;

      const token = await resolveFirebaseIdToken(nativeUser);
      if (!token) return null;

      const lastSignInCandidate =
        nativeUser?.metadata?.lastSignInTime ??
        nativeUser?.lastSignInTime ??
        extractJwtAuthTime(token);

      if (
        isFreshFirebaseUserForOtpFlow({
          userPhone: nativeUser.phoneNumber,
          targetPhone,
          lastSignInTime: lastSignInCandidate,
          flowStartedAtMs: activeOtpFlowStartedAt
        })
      ) {
        return { firebaseUser: nativeUser as FirebaseUser, firebaseIdToken: token };
      }
      return null;
    }

    const candidates = [firebaseAuth.currentUser, fallbackFirebaseAuth?.currentUser].filter(
      (u): u is FirebaseUser => Boolean(u && u.phoneNumber)
    );
    for (const candidate of candidates) {
      const token = await resolveFirebaseIdToken(candidate);
      if (!token) continue;
      const lastSignInCandidate = candidate.metadata?.lastSignInTime ?? extractJwtAuthTime(token);
      if (
        isFreshFirebaseUserForOtpFlow({
          userPhone: candidate.phoneNumber,
          targetPhone,
          lastSignInTime: lastSignInCandidate,
          flowStartedAtMs: activeOtpFlowStartedAt
        })
      ) {
        return { firebaseUser: candidate, firebaseIdToken: token };
      }
    }
  } catch {}

  return null;
}

/**
 * Sends phone OTP via official Google Firebase Phone Auth SDK only.
 * On native Android / iOS devices, utilizes native Play Integrity, Instant Verification,
 * and Google Play Services SMS Auto-Retrieval without web reCAPTCHA or localhost origin restrictions.
 * On Web, utilizes Firebase Web SDK with invisible reCAPTCHA first (escalating to visible reCAPTCHA on failure).
 */
export async function sendFirebasePhoneOtp(
  rawPhone: string,
  containerId = 'recaptcha-container',
  callbacks?: SendFirebaseOtpCallbacks
): Promise<SendFirebaseOtpResult> {
  const parsedPhone = parseIndianMobileNumber(rawPhone);
  if (!parsedPhone.valid) {
    return {
      success: false,
      error: parsedPhone.error || 'Please enter a valid 10-digit Indian mobile number.'
    };
  }

  const formattedPhone = parsedPhone.e164;
  const purpose = callbacks?.purpose || 'login';
  const requestSeq = ++activeSendRequestSeq;

  activeOtpFlowStartedAt = Date.now();
  lastSentPhoneNumber = formattedPhone;
  activeConfirmationResult = null;
  inFlightNativeVerificationPromise = null;
  inFlightNativeVerificationPhone = null;
  clearPendingPhoneOtpSession();
  clearNativePhoneListeners();

  // 1. Native Android & iOS Capacitor Platform Phone Auth (Firebase Native SDK + Play Integrity)
  if (Capacitor.isNativePlatform()) {
    try {
      logNativeOtpBreadcrumb('send_start');
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');

      const nativeResult = await new Promise<SendFirebaseOtpResult>(async (resolve) => {
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        let hasResolved = false;
        let hasHandledCompletion = false;

        const cleanupWaiters = () => {
          if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          try { activeNativeCodeSentSub?.remove?.(); } catch {}
          try { activeNativeFailedSub?.remove?.(); } catch {}
          activeNativeCodeSentSub = null;
          activeNativeFailedSub = null;
        };

        // Listen for Google Play Services SMS Auto-Retrieval & Instant Verification
        activeNativeCompletedSub = await FirebaseAuthentication.addListener('phoneVerificationCompleted', async (event) => {
          if (requestSeq !== activeSendRequestSeq || hasHandledCompletion) return;
          hasHandledCompletion = true;
          logNativeOtpBreadcrumb('auto_verified');

          const retrievedCode = (event?.verificationCode || '').replace(/\D/g, '').slice(0, 6);
          if (retrievedCode.length === 6) {
            try {
              callbacks?.onAutoFillOtp?.(retrievedCode);
            } catch {}
          }

          if (!hasResolved) {
            hasResolved = true;
            // Only drop phoneCodeSent waiter early if we already received a verified Firebase user;
            // otherwise keep it briefly in case phoneCodeSent delivers verificationId right after.
            if (event?.user) {
              cleanupWaiters();
            } else if (timeoutId) {
              clearTimeout(timeoutId);
              timeoutId = null;
            }
            resolve({
              success: true,
              formattedPhone,
              provider: 'firebase',
              autoVerified: true,
              message: `Verified ${formattedPhone} automatically.`
            });
          }

          const runCompletion = async (): Promise<VerifyFirebaseOtpResult> => {
            try {
              if (event?.user) {
                const firebaseIdToken = await resolveFirebaseIdToken(event.user as any);
                // Persist verified proof BEFORE clearing pending verificationId so manual
                // Verify Otp clicks never hit a false "Verification session expired" error.
                lastVerifiedFirebasePhoneProof = {
                  phone: formattedPhone,
                  firebaseUser: event.user as any,
                  firebaseIdToken,
                  verifiedAt: Date.now()
                };
                clearNativePhoneListeners();

                if (purpose === 'profile_update') {
                  clearPendingPhoneOtpSession();
                  return {
                    success: true,
                    firebaseUser: event.user as any
                  };
                }

                const bridgeResult = await bridgeVerifiedPhoneToSupabase(
                  formattedPhone,
                  undefined,
                  event.user as any,
                  firebaseIdToken
                );
                if (bridgeResult.success) {
                  clearPendingPhoneOtpSession();
                } else {
                  clearPendingPhoneOtpSession({ keepVerifiedProof: true });
                }
                return {
                  success: bridgeResult.success,
                  user: bridgeResult.user,
                  session: bridgeResult.session,
                  profile: bridgeResult.profile,
                  firebaseUser: event.user as any,
                  error: bridgeResult.error
                };
              }

              // Wait briefly for phoneCodeSent if verificationCode arrived milliseconds earlier
              if (retrievedCode.length === 6 && !activeNativeVerificationId) {
                await getPendingPhoneOtpSessionAsync();
                if (!activeNativeVerificationId) {
                  await new Promise((r) => setTimeout(r, 350));
                  await getPendingPhoneOtpSessionAsync();
                }
              }

              if (retrievedCode.length === 6 && activeNativeVerificationId) {
                if (purpose === 'profile_update') {
                  const verifyOnly = await verifyPhoneOtpOnly(retrievedCode, formattedPhone);
                  return {
                    success: verifyOnly.success,
                    error: verifyOnly.error
                  };
                }
                return await verifyFirebaseOtpAndBridgeToSupabase(retrievedCode, undefined, formattedPhone);
              }

              // Final check: native FirebaseAuth may already hold the freshly signed-in user
              const freshUser = await resolveFreshVerifiedFirebaseUser(formattedPhone);
              if (freshUser) {
                lastVerifiedFirebasePhoneProof = {
                  phone: formattedPhone,
                  firebaseUser: freshUser.firebaseUser,
                  firebaseIdToken: freshUser.firebaseIdToken,
                  verifiedAt: Date.now()
                };
                if (purpose === 'profile_update') {
                  clearPendingPhoneOtpSession();
                  return { success: true, firebaseUser: freshUser.firebaseUser };
                }
                const bridgeResult = await bridgeVerifiedPhoneToSupabase(
                  formattedPhone,
                  undefined,
                  freshUser.firebaseUser,
                  freshUser.firebaseIdToken
                );
                if (bridgeResult.success) {
                  clearPendingPhoneOtpSession();
                } else {
                  clearPendingPhoneOtpSession({ keepVerifiedProof: true });
                }
                return {
                  success: bridgeResult.success,
                  user: bridgeResult.user,
                  session: bridgeResult.session,
                  profile: bridgeResult.profile,
                  firebaseUser: freshUser.firebaseUser,
                  error: bridgeResult.error
                };
              }

              return {
                success: false,
                error: 'Automatic verification could not complete. Please enter the 6-digit OTP or request a new code.'
              };
            } catch (autoErr: any) {
              console.warn('[Native Firebase Phone Auth] Auto-completion error:', autoErr);
              return {
                success: false,
                error: autoErr?.message || 'Automatic verification failed. Please try again.'
              };
            }
          };

          const completionPromise = runCompletion();
          inFlightNativeVerificationPromise = completionPromise;
          inFlightNativeVerificationPhone = formattedPhone;

          try {
            const completionResult = await completionPromise;
            callbacks?.onNativeVerificationCompleted?.(completionResult);
          } finally {
            if (inFlightNativeVerificationPromise === completionPromise) {
              inFlightNativeVerificationPromise = null;
              inFlightNativeVerificationPhone = null;
            }
          }
        });

        // Auto-expire lingering SMS retrieval listener after 2 minutes
        activeNativeCompletedTimeoutId = setTimeout(() => {
          try { activeNativeCompletedSub?.remove?.(); } catch {}
          activeNativeCompletedSub = null;
          activeNativeCompletedTimeoutId = null;
        }, 120000);

        activeNativeCodeSentSub = await FirebaseAuthentication.addListener('phoneCodeSent', (event) => {
          if (requestSeq !== activeSendRequestSeq) return;
          if (event?.verificationId) {
            const sentAt = Date.now();
            activeNativeVerificationId = event.verificationId;
            savePendingPhoneOtpSession({
              phone10: parsedPhone.clean10,
              phone: formattedPhone,
              provider: 'firebase',
              channel: 'native',
              purpose,
              verificationId: event.verificationId,
              sentAt,
              createdAt: sentAt
            });
          }
          if (!hasResolved) {
            hasResolved = true;
            logNativeOtpBreadcrumb('code_sent');
            cleanupWaiters();
            resolve({
              success: true,
              formattedPhone,
              provider: 'firebase',
              message: `OTP verification code sent to ${formattedPhone}. Enter the 6-digit code below.`
            });
          }
        });

        activeNativeFailedSub = await FirebaseAuthentication.addListener('phoneVerificationFailed', (event) => {
          if (!hasResolved) {
            hasResolved = true;
            cleanupWaiters();
            clearNativePhoneListeners();
            const diagnostic = formatFirebasePhoneError(event);
            logNativeOtpBreadcrumb('failed', {
              errorCode: diagnostic.code,
              source: 'phoneVerificationFailed'
            });
            resolve({
              success: false,
              formattedPhone,
              isRateLimited: diagnostic.code === 'auth/too-many-requests' || diagnostic.code === 'auth/quota-exceeded',
              error: diagnostic.userMessage || (event as any)?.message || 'Failed to dispatch SMS verification on device.',
              diagnostic
            });
          }
        });

        // 120s safety watchdog timeout (gives users ample time to complete visual reCAPTCHA in Chrome Custom Tab on mobile networks)
        timeoutId = setTimeout(() => {
          if (!hasResolved) {
            hasResolved = true;
            cleanupWaiters();
            logNativeOtpBreadcrumb('timeout', { source: 'send_watchdog' });
            resolve({
              success: false,
              formattedPhone,
              error: `Timed out waiting for SMS dispatch. ${OTP_TIMEOUT_HINT}`
            });
          }
        }, 120000);

        try {
          await FirebaseAuthentication.signInWithPhoneNumber({ phoneNumber: formattedPhone, timeout: 120 });
        } catch (nativeErr: any) {
          if (!hasResolved) {
            hasResolved = true;
            cleanupWaiters();
            clearNativePhoneListeners();
            const diagnostic = formatFirebasePhoneError(nativeErr);
            logNativeOtpBreadcrumb('failed', {
              errorCode: diagnostic.code,
              source: 'signInWithPhoneNumber'
            });
            resolve({
              success: false,
              formattedPhone,
              isRateLimited: diagnostic.code === 'auth/too-many-requests' || diagnostic.code === 'auth/quota-exceeded',
              error: diagnostic.userMessage || nativeErr?.message || 'Failed to start phone verification on Android.',
              diagnostic
            });
          }
        }
      });

      if (nativeResult.success) {
        return nativeResult;
      }
      // Do NOT fall through to Web SDK signInWithPhoneNumber on Capacitor's https://localhost origin,
      // which triggers unauthorized-domain / default firebaseapp.com web reCAPTCHA failures.
      return {
        success: false,
        formattedPhone,
        isRateLimited: nativeResult.isRateLimited,
        diagnostic: nativeResult.diagnostic,
        error:
          nativeResult.error ||
          'Unable to complete native phone verification on this Android build. Please verify SHA-1/SHA-256 and Play Integrity in Firebase Console.',
      };
    } catch (pluginErr: any) {
      clearNativePhoneListeners();
      const diagnostic = formatFirebasePhoneError(pluginErr);
      logNativeOtpBreadcrumb('failed', {
        errorCode: diagnostic.code,
        source: 'native_plugin'
      });
      return {
        success: false,
        formattedPhone,
        diagnostic,
        error:
          diagnostic.userMessage ||
          pluginErr?.message ||
          'Native Firebase Phone Auth is unavailable in this build. Please reinstall from Google Play or rebuild the signed APK.',
      };
    }
  }

  // 2. Web Firebase Phone Auth SDK (Supports BOTH hidden invisible reCAPTCHA & visible inline captcha box)
  const effectiveRecaptchaMode: RecaptchaDisplayMode = callbacks?.recaptchaMode || 'invisible';
  const targetContainerId = resolveRecaptchaContainerId(effectiveRecaptchaMode, containerId);
  const requestedRecaptchaSize: 'invisible' | 'normal' =
    effectiveRecaptchaMode === 'visible' ? 'normal' : 'invisible';
  const WEB_OTP_SEND_TIMEOUT_MS = effectiveRecaptchaMode === 'visible' ? 90000 : 35000;

  const attemptWebFirebaseSend = async (
    authInstance: ReturnType<typeof getAuth>,
    forceFresh = false
  ) => {
    if (!forceFresh && activeRecaptchaRenderPromise && activeRecaptchaAuthInstance === authInstance) {
      await activeRecaptchaRenderPromise.catch(() => {});
    }
    const appVerifier = getOrCreateRecaptchaVerifier(
      targetContainerId,
      authInstance,
      forceFresh,
      { size: requestedRecaptchaSize }
    );
    activeRecaptchaConsumed = true;
    activeRecaptchaVerified = false;
    console.log(
      `[Firebase Phone Auth] Requesting Web SDK OTP dispatch (${effectiveRecaptchaMode} reCAPTCHA) for ${formattedPhone}...`
    );

    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    const confirmationResult = await Promise.race([
      signInWithPhoneNumber(authInstance, formattedPhone, appVerifier),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          const timeoutErr: any = new Error(
            `Verification timed out waiting for Google reCAPTCHA / Firebase SMS. ${OTP_TIMEOUT_HINT}`
          );
          timeoutErr.code = 'auth/network-request-failed';
          reject(timeoutErr);
        }, WEB_OTP_SEND_TIMEOUT_MS);
      })
    ]).finally(() => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    });

    if (requestSeq !== activeSendRequestSeq) {
      return {
        success: false as const,
        formattedPhone,
        error: 'OTP request superseded by a newer attempt.'
      };
    }

    activeConfirmationResult = confirmationResult;
    const authKind: 'primary' | 'fallback' =
      fallbackFirebaseAuth && authInstance === fallbackFirebaseAuth ? 'fallback' : 'primary';
    activeWebAuthInstanceKind = authKind;
    if (confirmationResult?.verificationId) {
      activeWebVerificationId = confirmationResult.verificationId;
      savePendingPhoneOtpSession({
        phone: formattedPhone,
        provider: 'firebase',
        channel: 'web',
        authInstance: authKind,
        purpose,
        verificationId: confirmationResult.verificationId,
        createdAt: Date.now()
      });
    }
    return {
      success: true as const,
      formattedPhone,
      provider: 'firebase' as const,
      message: `Firebase OTP code sent to ${formattedPhone}. Enter the 6-digit code below.`
    };
  };

  // When a visible captcha widget was already solved using the fallback dev authDomain,
  // use that exact auth instance so signInWithPhoneNumber consumes the verified token directly.
  const primaryWebAuthInstance =
    effectiveRecaptchaMode === 'visible' &&
    activeRecaptchaVerifier &&
    !activeRecaptchaConsumed &&
    activeRecaptchaSize === 'normal' &&
    activeRecaptchaHostId === targetContainerId &&
    activeRecaptchaAuthInstance
      ? activeRecaptchaAuthInstance
      : firebaseAuth;

  try {
    return await attemptWebFirebaseSend(primaryWebAuthInstance, false);
  } catch (webErr: any) {
    console.warn('[Firebase Phone Auth] Web SDK primary attempt failed:', webErr);
    resetRecaptchaVerifier(targetContainerId);

    const initialDiag = formatFirebasePhoneError(webErr);
    if (isRateLimitErrorCode(initialDiag.code)) {
      return {
        success: false,
        formattedPhone,
        isRateLimited: true,
        error: initialDiag.userMessage,
        diagnostic: initialDiag
      };
    }

    // Self-heal immediately if a stale/prewarmed widget threw "already been rendered in this element"
    if (isRecaptchaAlreadyRenderedError(webErr)) {
      try {
        console.log('[Firebase Phone Auth] Retrying Web SDK OTP on a brand-new virgin reCAPTCHA slot...');
        return await attemptWebFirebaseSend(primaryWebAuthInstance, true);
      } catch (freshErr: any) {
        webErr = freshErr;
        resetRecaptchaVerifier(targetContainerId);
      }
    }

    // Only fall back to default Firebase authDomain on local dev / preview hosts.
    // On production smartrun.in / www.smartrun.in / native APK, strictly enforce smartrun.in
    // so users never see or route through *.firebaseapp.com.
    const errCode = String(webErr?.code || '');
    const errMsg = String(webErr?.message || '').toLowerCase();
    const isDomainOrCaptchaErr =
      !isRateLimitErrorCode(errCode) &&
      (errCode === 'auth/unauthorized-domain' ||
        errCode === 'auth/captcha-check-failed' ||
        errCode === 'auth/invalid-app-credential' ||
        errCode === 'auth/internal-error' ||
        errMsg.includes('hostname match not found') ||
        errMsg.includes('recaptcha'));

    const canFallbackAuthDomain = shouldAllowFallbackFirebaseAuthDomain({
      isNativePlatform: Capacitor.isNativePlatform(),
      windowHostname: typeof window !== 'undefined' ? window.location.hostname : '',
    });

    if (
      canFallbackAuthDomain &&
      isDomainOrCaptchaErr &&
      primaryWebAuthInstance !== getFallbackFirebaseAuth() &&
      resolvedFirebaseConfig.authDomain !== firebaseConfig.authDomain
    ) {
      try {
        console.log('[Firebase Phone Auth] Retrying Web SDK OTP with dev preview fallback authDomain...');
        return await attemptWebFirebaseSend(getFallbackFirebaseAuth(), true);
      } catch (retryErr: any) {
        console.warn('[Firebase Phone Auth] Fallback authDomain retry also failed:', retryErr);
        resetRecaptchaVerifier(targetContainerId);
        const retryDiag = formatFirebasePhoneError(retryErr);
        return {
          success: false,
          formattedPhone,
          isRateLimited: isRateLimitErrorCode(retryDiag.code),
          error: retryDiag.userMessage || retryErr?.message || 'Failed to dispatch OTP verification code.',
          diagnostic: retryDiag
        };
      }
    }

    const diagnostic = formatFirebasePhoneError(webErr);
    return {
      success: false,
      formattedPhone,
      isRateLimited: isRateLimitErrorCode(diagnostic.code),
      error: diagnostic.userMessage || webErr?.message || 'Failed to dispatch OTP verification code.',
      diagnostic
    };
  }
}

export interface VerifyFirebaseOtpResult {
  success: boolean;
  user?: any;
  session?: any;
  profile?: UserProfile;
  firebaseUser?: FirebaseUser;
  error?: string;
}

/**
 * Verifies the 6-digit OTP code directly using Firebase Auth confirmation result or Native Android plugin,
 * then bridges the authenticated Firebase phone identity into the EXACT SAME Supabase account and user session!
 */
export async function verifyFirebaseOtpAndBridgeToSupabase(
  otpCode: string,
  userFullName?: string,
  phoneOverride?: string
): Promise<VerifyFirebaseOtpResult> {
  const cleanCode = (otpCode || '').trim();
  if (!cleanCode || cleanCode.length < 6) {
    return {
      success: false,
      error: 'Please enter the complete 6-digit verification code.'
    };
  }

  // Hydrate persisted verificationId from durableStorage (Capacitor Preferences) if Android recreated
  // or killed the app/WebView after SMS dispatch.
  if (!activeNativeVerificationId && !activeConfirmationResult && !activeWebVerificationId) {
    const restoredPending = await getPendingPhoneOtpSessionAsync();
    if (restoredPending && phoneOverride) {
      const override10 = formatToE164Phone(phoneOverride).replace(/\D/g, '').slice(-10);
      if (override10 && restoredPending.phone10 !== override10) {
        activeNativeVerificationId = null;
        activeWebVerificationId = null;
      }
    }
  }

  const verifiedPhoneNumber = phoneOverride ? formatToE164Phone(phoneOverride) : lastSentPhoneNumber;
  if (!verifiedPhoneNumber) {
    return {
      success: false,
      error: 'Could not determine verified phone number from session.'
    };
  }

  const cleanTarget10 = verifiedPhoneNumber.replace(/\D/g, '').slice(-10);
  const inFlightClean10 = (inFlightNativeVerificationPhone || '').replace(/\D/g, '').slice(-10);
  const hasInFlightForPhone = Boolean(
    inFlightNativeVerificationPromise && inFlightClean10 && inFlightClean10 === cleanTarget10
  );

  // If native auto-verification is already bridging this exact phone number, converge on its result
  // instead of racing and hitting a false "Verification session expired" error.
  if (hasInFlightForPhone && inFlightNativeVerificationPromise) {
    const inFlightResult = await inFlightNativeVerificationPromise.catch(() => null);
    if (inFlightResult?.success) {
      return inFlightResult;
    }
  }

  let firebaseUser: FirebaseUser | undefined;
  let firebaseIdToken: string | undefined;

  const hasValidProof = isRecentFirebasePhoneProofValid(
    lastVerifiedFirebasePhoneProof,
    verifiedPhoneNumber
  );

  const strategy = resolveVerifyOtpStrategy({
    hasInFlightNative: false,
    hasValidCachedProof: hasValidProof,
    hasNativeVerificationId: Boolean(activeNativeVerificationId),
    hasWebConfirmationResult: Boolean(activeConfirmationResult),
    hasWebVerificationId: Boolean(!Capacitor.isNativePlatform() && activeWebVerificationId),
    hasFreshCurrentUser: true // checked asynchronously in fallback branch
  });

  // 1. Verify OTP with Firebase (or reuse verified Firebase proof / fresh auto-verified session)
  if (strategy === 'cached_proof' && lastVerifiedFirebasePhoneProof) {
    firebaseUser = lastVerifiedFirebasePhoneProof.firebaseUser;
    firebaseIdToken =
      lastVerifiedFirebasePhoneProof.firebaseIdToken || (await resolveFirebaseIdToken(firebaseUser));
  } else if (strategy === 'native_verification_id' && activeNativeVerificationId) {
    try {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
      const signInResult = await FirebaseAuthentication.confirmVerificationCode({
        verificationId: activeNativeVerificationId,
        verificationCode: cleanCode
      });
      firebaseUser = signInResult.user as any;
      firebaseIdToken = await resolveFirebaseIdToken(firebaseUser);
      lastVerifiedFirebasePhoneProof = {
        phone: verifiedPhoneNumber,
        firebaseUser,
        firebaseIdToken,
        verifiedAt: Date.now()
      };
      clearPendingPhoneOtpSession({ keepVerifiedProof: true });
      clearNativePhoneListeners();
      console.log('[Native Firebase Phone Auth] Successfully verified OTP! Native User UID:', signInResult.user?.uid);
    } catch (err: any) {
      // Race recovery: Android Play Services onVerificationCompleted may have already verified
      // and consumed this exact OTP milliseconds before manual confirmVerificationCode ran.
      if (inFlightNativeVerificationPromise && inFlightNativeVerificationPhone) {
        const raced = await inFlightNativeVerificationPromise.catch(() => null);
        if (raced?.success) {
          return raced;
        }
      }
      if (isRecentFirebasePhoneProofValid(lastVerifiedFirebasePhoneProof, verifiedPhoneNumber)) {
        firebaseUser = lastVerifiedFirebasePhoneProof?.firebaseUser;
        firebaseIdToken =
          lastVerifiedFirebasePhoneProof?.firebaseIdToken ||
          (await resolveFirebaseIdToken(firebaseUser));
      } else {
        const freshUser = await resolveFreshVerifiedFirebaseUser(verifiedPhoneNumber);
        if (freshUser) {
          firebaseUser = freshUser.firebaseUser;
          firebaseIdToken = freshUser.firebaseIdToken;
          lastVerifiedFirebasePhoneProof = {
            phone: verifiedPhoneNumber,
            firebaseUser,
            firebaseIdToken,
            verifiedAt: Date.now()
          };
          clearPendingPhoneOtpSession({ keepVerifiedProof: true });
          clearNativePhoneListeners();
        } else {
          const diagnostic = formatFirebasePhoneError(err);
          logNativeOtpBreadcrumb('failed', {
            errorCode: diagnostic.code,
            source: 'confirmVerificationCode'
          });
          if (isExpiredOtpErrorCode(diagnostic.code)) {
            clearPendingPhoneOtpSession();
            clearNativePhoneListeners();
          }
          return {
            success: false,
            error: diagnostic.userMessage || err?.message || 'Invalid 6-digit verification code. Please check and try again.'
          };
        }
      }
    }
  } else if (strategy === 'web_confirmation_result' && activeConfirmationResult) {
    try {
      const userCredential = await activeConfirmationResult.confirm(cleanCode);
      firebaseUser = userCredential.user;
      firebaseIdToken = await resolveFirebaseIdToken(firebaseUser);
      lastVerifiedFirebasePhoneProof = {
        phone: verifiedPhoneNumber,
        firebaseUser,
        firebaseIdToken,
        verifiedAt: Date.now()
      };
      activeConfirmationResult = null;
      clearPendingPhoneOtpSession({ keepVerifiedProof: true });
      resetRecaptchaVerifier();
      console.log('[Firebase Phone Auth] Successfully verified OTP! Firebase UID:', firebaseUser.uid);
    } catch (err: any) {
      console.error('[Firebase Phone Auth] OTP verification failed:', err);
      const diagnostic = formatFirebasePhoneError(err);
      if (isExpiredOtpErrorCode(diagnostic.code)) {
        activeConfirmationResult = null;
        clearPendingPhoneOtpSession();
        resetRecaptchaVerifier();
      }
      return {
        success: false,
        error:
          diagnostic.code === 'auth/invalid-verification-code'
            ? 'Invalid 6-digit verification code. Please check and try again.'
            : isExpiredOtpErrorCode(diagnostic.code)
            ? 'Verification code has expired. Please request a new code.'
            : diagnostic.userMessage || err?.message || 'Failed to verify OTP code with Firebase.'
      };
    }
  } else if (strategy === 'web_verification_id' && activeWebVerificationId) {
    try {
      const targetAuth =
        activeWebAuthInstanceKind === 'fallback' ? getFallbackFirebaseAuth() : firebaseAuth;
      const credential = PhoneAuthProvider.credential(activeWebVerificationId, cleanCode);
      const userCredential = await signInWithCredential(targetAuth, credential);
      firebaseUser = userCredential.user;
      firebaseIdToken = await resolveFirebaseIdToken(firebaseUser);
      lastVerifiedFirebasePhoneProof = {
        phone: verifiedPhoneNumber,
        firebaseUser,
        firebaseIdToken,
        verifiedAt: Date.now()
      };
      clearPendingPhoneOtpSession({ keepVerifiedProof: true });
      resetRecaptchaVerifier();
      console.log('[Firebase Phone Auth] Verified OTP via persisted verificationId! Firebase UID:', firebaseUser.uid);
    } catch (err: any) {
      console.error('[Firebase Phone Auth] Persisted verificationId OTP confirmation failed:', err);
      const diagnostic = formatFirebasePhoneError(err);
      if (isExpiredOtpErrorCode(diagnostic.code)) {
        clearPendingPhoneOtpSession();
        resetRecaptchaVerifier();
      }
      return {
        success: false,
        error:
          diagnostic.code === 'auth/invalid-verification-code'
            ? 'Invalid 6-digit verification code. Please check and try again.'
            : isExpiredOtpErrorCode(diagnostic.code)
            ? 'Verification code has expired. Please request a new code.'
            : diagnostic.userMessage || err?.message || 'Failed to verify OTP code with Firebase.'
      };
    }
  } else {
    // Last-chance recovery: check if Firebase Auth already holds a freshly verified user
    // from THIS OTP flow (e.g. instant auto-verification completed right before tapping Verify Otp).
    const freshUser = await resolveFreshVerifiedFirebaseUser(verifiedPhoneNumber);
    if (freshUser) {
      firebaseUser = freshUser.firebaseUser;
      firebaseIdToken = freshUser.firebaseIdToken;
      lastVerifiedFirebasePhoneProof = {
        phone: verifiedPhoneNumber,
        firebaseUser,
        firebaseIdToken,
        verifiedAt: Date.now()
      };
    } else {
      return {
        success: false,
        error: 'Verification session expired. Please request a new OTP code.'
      };
    }
  }

  // 2. Bridge verified Firebase phone identity into Supabase
  const bridgeResult = await bridgeVerifiedPhoneToSupabase(
    verifiedPhoneNumber,
    userFullName,
    firebaseUser,
    firebaseIdToken
  );
  if (!bridgeResult.success) {
    return {
      success: false,
      error: bridgeResult.error || 'Failed to authenticate into Supabase account.'
    };
  }

  // Clear cached verified proof only AFTER the Supabase session bridge succeeds
  clearPendingPhoneOtpSession();

  return {
    success: true,
    user: bridgeResult.user,
    session: bridgeResult.session,
    profile: bridgeResult.profile,
    firebaseUser
  };
}

/**
 * Verifies phone OTP directly with Firebase Auth WITHOUT altering the active Supabase session.
 * Used when an already authenticated user links or verifies their mobile number in UpdateMobileSubPage.
 */
export async function verifyPhoneOtpOnly(
  otpCode: string,
  targetPhone?: string
): Promise<{ success: boolean; formattedPhone?: string; error?: string }> {
  const cleanCode = (otpCode || '').trim();
  const parsedTarget = parseIndianMobileNumber(targetPhone || lastSentPhoneNumber || '');

  if (!parsedTarget.valid) {
    return {
      success: false,
      error: parsedTarget.error || 'Invalid mobile number.'
    };
  }

  const formattedPhone = parsedTarget.e164;

  if (cleanCode.length !== 6) {
    return {
      success: false,
      error: 'Please enter the complete 6-digit verification code.'
    };
  }

  // Hydrate persisted verificationId from durableStorage if Android WebView or browser restarted
  if (!activeNativeVerificationId && !activeConfirmationResult && !activeWebVerificationId) {
    const restoredPending = await getPendingPhoneOtpSessionAsync();
    if (restoredPending && restoredPending.phone10 !== parsedTarget.clean10) {
      activeNativeVerificationId = null;
      activeWebVerificationId = null;
    }
  }

  if (isRecentFirebasePhoneProofValid(lastVerifiedFirebasePhoneProof, formattedPhone)) {
    clearPendingPhoneOtpSession();
    return { success: true, formattedPhone };
  }

  if (activeNativeVerificationId) {
    try {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
      await FirebaseAuthentication.confirmVerificationCode({
        verificationId: activeNativeVerificationId,
        verificationCode: cleanCode
      });
      clearPendingPhoneOtpSession();
      clearNativePhoneListeners();
      console.log('[Native Firebase Phone Auth] Phone number updated and verified successfully.');
      return { success: true, formattedPhone };
    } catch (err: any) {
      console.error('[Native Firebase Phone Auth] Profile update OTP verification error:', err);
      const freshUser = await resolveFreshVerifiedFirebaseUser(formattedPhone);
      if (freshUser) {
        clearPendingPhoneOtpSession();
        clearNativePhoneListeners();
        return { success: true, formattedPhone };
      }
      const diagnostic = formatFirebasePhoneError(err);
      if (isExpiredOtpErrorCode(diagnostic.code)) {
        clearPendingPhoneOtpSession();
        clearNativePhoneListeners();
      }
      return {
        success: false,
        error: diagnostic.userMessage || err?.message || 'Invalid 6-digit OTP code.'
      };
    }
  } else if (activeConfirmationResult) {
    try {
      await activeConfirmationResult.confirm(cleanCode);
      activeConfirmationResult = null;
      clearPendingPhoneOtpSession();
      resetRecaptchaVerifier();
      console.log('[Firebase Phone Auth] Phone number updated and verified successfully.');
      return { success: true, formattedPhone };
    } catch (err: any) {
      console.error('[Firebase Phone Auth] Profile update OTP verification error:', err);
      const diagnostic = formatFirebasePhoneError(err);
      if (isExpiredOtpErrorCode(diagnostic.code)) {
        activeConfirmationResult = null;
        clearPendingPhoneOtpSession();
        resetRecaptchaVerifier();
      }
      return {
        success: false,
        error:
          diagnostic.code === 'auth/invalid-verification-code'
            ? 'Invalid 6-digit OTP code.'
            : isExpiredOtpErrorCode(diagnostic.code)
            ? 'Verification code has expired. Please request a new code.'
            : diagnostic.userMessage || err?.message || 'Failed to verify OTP code.'
      };
    }
  } else if (!Capacitor.isNativePlatform() && activeWebVerificationId) {
    try {
      const targetAuth =
        activeWebAuthInstanceKind === 'fallback' ? getFallbackFirebaseAuth() : firebaseAuth;
      const credential = PhoneAuthProvider.credential(activeWebVerificationId, cleanCode);
      await signInWithCredential(targetAuth, credential);
      clearPendingPhoneOtpSession();
      resetRecaptchaVerifier();
      console.log('[Firebase Phone Auth] Phone number updated and verified via persisted verificationId.');
      return { success: true, formattedPhone };
    } catch (err: any) {
      console.error('[Firebase Phone Auth] Persisted verificationId profile OTP error:', err);
      const diagnostic = formatFirebasePhoneError(err);
      if (isExpiredOtpErrorCode(diagnostic.code)) {
        clearPendingPhoneOtpSession();
        resetRecaptchaVerifier();
      }
      return {
        success: false,
        error:
          diagnostic.code === 'auth/invalid-verification-code'
            ? 'Invalid 6-digit OTP code.'
            : isExpiredOtpErrorCode(diagnostic.code)
            ? 'Verification code has expired. Please request a new code.'
            : diagnostic.userMessage || err?.message || 'Failed to verify OTP code.'
      };
    }
  }

  const freshUser = await resolveFreshVerifiedFirebaseUser(formattedPhone);
  if (freshUser) {
    clearPendingPhoneOtpSession();
    return { success: true, formattedPhone };
  }

  return {
    success: false,
    error: 'Verification session expired. Please request a new OTP code.'
  };
}

/**
 * Bridges any verified phone number into a genuine, persistent Supabase Auth session
 * guaranteeing that the user retains the same account, order history, addresses, and profile.
 */
export async function bridgeVerifiedPhoneToSupabase(
  verifiedPhoneNumber: string,
  preferredName?: string,
  firebaseUser?: FirebaseUser,
  firebaseIdToken?: string
): Promise<{
  success: boolean;
  user: any;
  session: any;
  profile: UserProfile;
  error?: string;
}> {
  const clean10 = verifiedPhoneNumber.replace(/\D/g, '').slice(-10);
  const formattedE164 = `+91${clean10}`;
  const canonicalEmail = `p${clean10}@girirajpower.internal`;

  // Step 0: Ensure any previous different user session in the client is signed out cleanly
  try {
    const { data: currentAuth } = await supabase.auth.getUser();
    if (currentAuth?.user && currentAuth.user.email !== canonicalEmail) {
      await supabase.auth.signOut({ scope: 'local' });
    }
  } catch {
    // Ignore signout cleanup errors
  }

  // Pre-resolve existing customer profile across backend resolver and local storage
  let preResolvedUserId = '';
  let preResolvedName = preferredName || '';
  let preResolvedEmail = '';
  let preResolvedPhoto = '';
  let preResolvedDob = '';
  let preResolvedWallet = 0;
  let preResolvedRefund = 0;
  let preResolvedCashback = 0;

  try {
    const resolveRes = await fetch(apiUrl('/api/auth/resolve-phone-user'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: clean10 })
    }).catch(() => null);

    if (resolveRes && resolveRes.ok) {
      const resolveJson = await resolveRes.json().catch(() => null);
      if (resolveJson?.profile) {
        const p = resolveJson.profile;
        if (p.user_id) preResolvedUserId = p.user_id;
        if (p.full_name) preResolvedName = p.full_name;
        if (p.email && !p.email.includes('@girirajpower.internal')) preResolvedEmail = p.email;
        if (p.avatar_url) preResolvedPhoto = p.avatar_url;
        if (p.dob) preResolvedDob = p.dob;
        if (p.wallet_balance !== undefined) preResolvedWallet = Number(p.wallet_balance);
        if (p.refund_balance !== undefined) preResolvedRefund = Number(p.refund_balance);
        if (p.cashback_balance !== undefined) preResolvedCashback = Number(p.cashback_balance);
      }
    }
  } catch (e) {
    console.debug('[Phone Bridge] Profile resolver notice:', e);
  }

  const existingPhoneLocal = getSavedUserProfile(`phone_${clean10}`);
  if (existingPhoneLocal) {
    if (!preResolvedUserId && existingPhoneLocal.id && !existingPhoneLocal.id.startsWith('phone_')) {
      preResolvedUserId = existingPhoneLocal.id;
    }
    if (!preResolvedName && existingPhoneLocal.name) preResolvedName = existingPhoneLocal.name;
    if (!preResolvedEmail && existingPhoneLocal.email && !existingPhoneLocal.email.includes('@girirajpower.internal')) {
      preResolvedEmail = existingPhoneLocal.email;
    }
    if (!preResolvedPhoto && existingPhoneLocal.photoURL) preResolvedPhoto = existingPhoneLocal.photoURL;
    if (!preResolvedDob && existingPhoneLocal.dob) preResolvedDob = existingPhoneLocal.dob;
    if (!preResolvedWallet && existingPhoneLocal.walletBalance) preResolvedWallet = existingPhoneLocal.walletBalance;
    if (!preResolvedRefund && existingPhoneLocal.refundBalance) preResolvedRefund = existingPhoneLocal.refundBalance;
    if (!preResolvedCashback && existingPhoneLocal.cashbackBalance) preResolvedCashback = existingPhoneLocal.cashbackBalance;
  }

  let supabaseUser: any = null;
  let supabaseSession: any = null;

  try {
    // Step 1: Exchange verified Firebase ID token / server OTP proof for a server-minted
    // Supabase session (access_token + refresh_token). The server rotates the internal user's
    // password to a fresh random 36-byte secret and signs in server-side; the client never
    // holds or computes any password for phone accounts.
    const resolvedToken = firebaseIdToken || (await resolveFirebaseIdToken(firebaseUser));
    const sessionProvRes = await fetch(apiUrl('/api/auth/phone-login-session'), {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders(),
      body: JSON.stringify({
        phone: clean10,
        fullName: preResolvedName || preferredName || 'Customer',
        preResolvedUserId: preResolvedUserId || undefined,
        firebaseIdToken: resolvedToken || undefined
      })
    });

    const provData = await sessionProvRes.json().catch(() => null);
    if (!sessionProvRes.ok || !provData?.success) {
      return {
        success: false,
        user: null,
        session: null,
        profile: {
          id: preResolvedUserId || `uid_${clean10}`,
          phone: formattedE164,
          phoneVerified: false,
          name: preResolvedName || preferredName || 'Customer',
          email: preResolvedEmail || '',
          emailVerified: false
        },
        error:
          provData?.error ||
          'Phone verification session could not be established. Please verify your OTP again.'
      };
    }

    if (provData.sessionToken) {
      setServerAuthToken(provData.sessionToken);
    }
    if (provData.effectiveUserId && !preResolvedUserId) {
      preResolvedUserId = provData.effectiveUserId;
    }
    if (provData.resolvedName && (!preResolvedName || preResolvedName === 'Customer')) {
      preResolvedName = provData.resolvedName;
    }
    if (provData.resolvedEmail && !preResolvedEmail) {
      preResolvedEmail = provData.resolvedEmail;
    }

    // Step 2: Hydrate Supabase client exclusively via supabase.auth.setSession()
    if (provData.session?.access_token && provData.session?.refresh_token) {
      const { data: setSessionData, error: setSessionErr } = await supabase.auth.setSession({
        access_token: provData.session.access_token,
        refresh_token: provData.session.refresh_token
      });
      if (setSessionErr) {
        return {
          success: false,
          user: null,
          session: null,
          profile: {
            id: preResolvedUserId || `uid_${clean10}`,
            phone: formattedE164,
            phoneVerified: false,
            name: preResolvedName || preferredName || 'Customer',
            email: preResolvedEmail || '',
            emailVerified: false
          },
          error: setSessionErr.message || 'Failed to activate authenticated session.'
        };
      }
      supabaseSession = setSessionData?.session || provData.session;
      supabaseUser = setSessionData?.user || provData.user || null;
    } else if (provData.user) {
      supabaseUser = provData.user;
    } else {
      console.info('[Phone Bridge] Operating with server-verified phone identity:', preResolvedUserId || clean10);
      supabaseUser = {
        id: preResolvedUserId || `uid_${clean10}`,
        email: preResolvedEmail || canonicalEmail,
        phone: formattedE164,
        user_metadata: {
          full_name: sanitizeCustomerName(preResolvedName) || sanitizeCustomerName(preferredName) || 'Customer',
          phone: formattedE164,
          master_user_id: preResolvedUserId || `uid_${clean10}`
        }
      };
    }

    const effectiveUserId = preResolvedUserId || supabaseUser?.user_metadata?.master_user_id || supabaseUser?.id || `uid_${clean10}`;
    const scope = `uid_${effectiveUserId}`;
    setActiveUserScope(scope);

    // Step 3: Fetch linked user profile from user_profiles table (querying effectiveUserId)
    let resolvedName = sanitizeCustomerName(preResolvedName) || sanitizeCustomerName(preferredName) || 'Customer';
    let resolvedEmail = preResolvedEmail || '';
    let resolvedDob = preResolvedDob || '';
    let resolvedPhoto = preResolvedPhoto || '';
    let resolvedWallet = preResolvedWallet || 0;
    let resolvedRefund = preResolvedRefund || 0;
    let resolvedCashback = preResolvedCashback || 0;

    try {
      const { data: userProfileRecord } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('user_id', effectiveUserId)
        .maybeSingle();

      if (userProfileRecord) {
        if (userProfileRecord.full_name) {
          const cleanDbName = sanitizeCustomerName(userProfileRecord.full_name);
          if (cleanDbName) resolvedName = cleanDbName;
        }
        // ONLY accept email if it is a real, non-internal email
        if (userProfileRecord.email && !userProfileRecord.email.includes('@girirajpower.internal')) {
          resolvedEmail = userProfileRecord.email;
        }
        if (userProfileRecord.avatar_url) resolvedPhoto = userProfileRecord.avatar_url;
        if (userProfileRecord.dob) resolvedDob = userProfileRecord.dob;
        if (userProfileRecord.wallet_balance !== undefined) resolvedWallet = userProfileRecord.wallet_balance;
        if (userProfileRecord.refund_balance !== undefined) resolvedRefund = userProfileRecord.refund_balance;
        if (userProfileRecord.cashback_balance !== undefined) resolvedCashback = userProfileRecord.cashback_balance;
      }
    } catch (e) {
      console.debug('[Firebase-Supabase Bridge] Cloud profile query notice:', e);
    }

    // Check localStorage fallback STRICTLY for this user's scope
    const localProfile = getSavedUserProfile(scope);
    if (localProfile) {
      if (!resolvedName || resolvedName === 'Customer') {
        const cleanLocalName = sanitizeCustomerName(localProfile.name);
        if (cleanLocalName) resolvedName = cleanLocalName;
      }
      if (!resolvedEmail && localProfile.email && !localProfile.email.includes('@girirajpower.internal')) {
        resolvedEmail = localProfile.email;
      }
      if (!resolvedPhoto) resolvedPhoto = localProfile.photoURL || '';
      if (!resolvedDob) resolvedDob = localProfile.dob || '';
      if (!resolvedWallet && localProfile.walletBalance) resolvedWallet = localProfile.walletBalance;
      if (!resolvedRefund && localProfile.refundBalance) resolvedRefund = localProfile.refundBalance;
      if (!resolvedCashback && localProfile.cashbackBalance) resolvedCashback = localProfile.cashbackBalance;
    }

    // Sync Auth metadata with user details so Supabase Auth table reflects them
    try {
      await supabase.auth.updateUser({
        data: {
          phone: formattedE164,
          contact_number: formattedE164,
          full_name: resolvedName,
          master_user_id: effectiveUserId,
          linked_user_id: effectiveUserId,
          ...(firebaseUser?.uid ? { firebase_uid: firebaseUser.uid } : {}),
          ...(resolvedEmail ? { real_email: resolvedEmail } : {})
        }
      });
    } catch {}

    const finalizedProfile: UserProfile = {
      id: effectiveUserId,
      phone: formattedE164,
      phoneVerified: true,
      name: resolvedName,
      email: resolvedEmail,
      emailVerified: Boolean(resolvedEmail),
      photoURL: resolvedPhoto,
      dob: resolvedDob,
      walletBalance: resolvedWallet,
      refundBalance: resolvedRefund,
      cashbackBalance: resolvedCashback
    };

    // Save profile under both user scope AND phone scope for instant multi-login consistency
    saveUserProfile(finalizedProfile, scope);
    saveUserProfile(finalizedProfile, `phone_${clean10}`);
    if (supabaseUser?.id && supabaseUser.id !== effectiveUserId) {
      saveUserProfile(finalizedProfile, `uid_${supabaseUser.id}`);
    }

    // Save to user_profiles table in Supabase under effective master user_id
    try {
      await supabase.from('user_profiles').upsert(
        {
          user_id: effectiveUserId,
          phone: formattedE164,
          full_name: resolvedName,
          email: resolvedEmail || null,
          avatar_url: resolvedPhoto || null,
          dob: resolvedDob || null,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'user_id' }
      );

      if (supabaseUser?.id && supabaseUser.id !== effectiveUserId) {
        try {
          await supabase.from('user_profiles').upsert(
            {
              user_id: supabaseUser.id,
              phone: formattedE164,
              full_name: resolvedName,
              email: resolvedEmail || null,
              avatar_url: resolvedPhoto || null,
              dob: resolvedDob || null,
              updated_at: new Date().toISOString()
            },
            { onConflict: 'user_id' }
          );
        } catch {}
      }
    } catch {}

    // Synchronize to backend server-side store
    fetch(apiUrl('/api/user-profile'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: effectiveUserId,
        phone: formattedE164,
        full_name: resolvedName,
        email: resolvedEmail || null,
        avatar_url: resolvedPhoto || null,
        dob: resolvedDob || null
      })
    }).catch(() => {});

    // Sync login profile to Firebase on backend server
    try {
      fetch(apiUrl('/api/auth/sync-user-to-firebase'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: effectiveUserId,
          profile: {
            phone: formattedE164,
            full_name: resolvedName,
            email: resolvedEmail || undefined,
            avatar_url: resolvedPhoto || undefined,
            dob: resolvedDob || undefined
          }
        })
      }).catch(() => {});
    } catch {}

    const unifiedUser = {
      ...(supabaseUser || {}),
      id: effectiveUserId,
      auth_id: supabaseUser?.id,
      email: resolvedEmail || supabaseUser?.email,
      phone: formattedE164,
      user_metadata: {
        ...(supabaseUser?.user_metadata || {}),
        full_name: resolvedName,
        name: resolvedName,
        phone: formattedE164,
        master_user_id: effectiveUserId,
        linked_user_id: effectiveUserId,
        real_email: resolvedEmail
      }
    };

    return {
      success: true,
      user: unifiedUser,
      session: supabaseSession,
      profile: finalizedProfile
    };
  } catch (bridgeErr: any) {
    console.error('[Firebase-Supabase Bridge Error]:', bridgeErr);
    return {
      success: false,
      user: null,
      session: null,
      profile: {
        id: `uid_${clean10}`,
        phone: formattedE164,
        phoneVerified: true,
        name: preferredName || 'Customer',
        email: '',
        emailVerified: false
      },
      error: bridgeErr?.message || 'Authentication bridge failed.'
    };
  }
}

/**
 * Sign out from both Firebase Auth (Web + Fallback + Native Capacitor) and Supabase Auth
 */
export async function signOutFromAll(): Promise<void> {
  activeSendRequestSeq += 1;
  try {
    await firebaseSignOut(firebaseAuth);
  } catch {}
  try {
    if (fallbackFirebaseAuth) {
      await firebaseSignOut(fallbackFirebaseAuth);
    }
  } catch {}
  try {
    if (Capacitor.isNativePlatform()) {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
      await FirebaseAuthentication.signOut();
    }
  } catch {}
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch {}
  try {
    await supabase.auth.signOut();
  } catch {}
  resetRecaptchaVerifier();
  clearNativePhoneListeners();
  clearPendingPhoneOtpSession();
  activeConfirmationResult = null;
  activeWebVerificationId = null;
  activeOtpFlowStartedAt = 0;
  inFlightNativeVerificationPromise = null;
  inFlightNativeVerificationPhone = null;
  lastSentPhoneNumber = null;
}
