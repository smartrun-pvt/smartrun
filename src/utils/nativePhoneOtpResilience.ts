import { Capacitor } from '@capacitor/core';
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  parseIndianMobileNumber,
  shouldRestorePendingOtpSession
} from './firebaseAuthDomain';

export const NATIVE_PENDING_PHONE_OTP_STORAGE_KEY = 'smartrun_pending_phone_otp_v1';
export const NATIVE_PENDING_PHONE_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const NATIVE_PENDING_PHONE_OTP_MAX_FUTURE_SKEW_MS = 60 * 1000; // 1 minute clock skew tolerance

export const NATIVE_APP_NOT_AUTHORIZED_MESSAGE =
  'This app build is not registered for sign-in. Please update the app from Play Store or contact support.';

export type NativeOtpBreadcrumbStep =
  | 'send_start'
  | 'code_sent'
  | 'auto_verified'
  | 'failed'
  | 'timeout';

export interface PersistedNativeOtpSession {
  phone10: string;
  verificationId: string;
  sentAt: number;
  phone: string; // E.164 (+91XXXXXXXXXX)
  provider: 'firebase';
  channel?: 'native' | 'web';
  authInstance?: 'primary' | 'fallback';
  purpose?: 'login' | 'profile_update';
  createdAt: number;
}

export interface PersistedNativeOtpSessionInput {
  phone10?: string;
  phone?: string;
  verificationId?: string;
  sentAt?: number;
  createdAt?: number;
  provider?: 'firebase';
  channel?: 'native' | 'web';
  authInstance?: 'primary' | 'fallback';
  purpose?: 'login' | 'profile_update';
}

export interface ParsedPendingOtpResult {
  session: PersistedNativeOtpSession | null;
  expired: boolean;
  malformed: boolean;
}

export interface RestoreNativeOtpDecision {
  shouldRestore: boolean;
  phone10: string;
  phoneE164: string;
  verificationId: string;
  resendCooldownSeconds: number;
}

export interface PendingOtpDurableAdapter {
  getItem: (key: string) => string | null;
  getItemAsync?: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface NativeOtpBreadcrumbDetails {
  errorCode?: string;
  source?: string;
}

export interface NativeOtpBreadcrumbSinks {
  consoleInfo?: (message: string) => void;
  consoleWarn?: (message: string) => void;
  crashlyticsLog?: (message: string) => void | Promise<void>;
}

/**
 * Checks if a pending OTP timestamp is expired (> 10 minutes old) or invalid.
 */
export function isPendingNativeOtpSessionExpired(
  sentAtMs: number,
  nowMs: number = Date.now(),
  ttlMs: number = NATIVE_PENDING_PHONE_OTP_TTL_MS
): boolean {
  if (!Number.isFinite(sentAtMs) || sentAtMs <= 0) return true;
  if (!Number.isFinite(nowMs) || nowMs <= 0) return true;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return true;

  const elapsedMs = nowMs - sentAtMs;
  if (elapsedMs > ttlMs) return true;
  if (elapsedMs < -NATIVE_PENDING_PHONE_OTP_MAX_FUTURE_SKEW_MS) return true;
  return false;
}

/**
 * Normalizes and validates a pending OTP session before persisting to durableStorage.
 * Persists { phone10, verificationId, sentAt } alongside compatible metadata fields.
 */
export function normalizePersistedNativeOtpSession(
  input: PersistedNativeOtpSessionInput | null | undefined,
  nowMs: number = Date.now()
): PersistedNativeOtpSession | null {
  if (!input) return null;

  const rawPhone = (input.phone10 || input.phone || '').trim();
  const parsedPhone = parseIndianMobileNumber(rawPhone);
  if (!parsedPhone.valid) return null;

  const verificationId = typeof input.verificationId === 'string' ? input.verificationId.trim() : '';
  if (!verificationId) return null;

  const rawSentAt =
    typeof input.sentAt === 'number' && Number.isFinite(input.sentAt)
      ? input.sentAt
      : typeof input.createdAt === 'number' && Number.isFinite(input.createdAt)
      ? input.createdAt
      : nowMs;

  if (!Number.isFinite(rawSentAt) || rawSentAt <= 0) return null;

  return {
    phone10: parsedPhone.clean10,
    verificationId,
    sentAt: rawSentAt,
    phone: parsedPhone.e164,
    provider: 'firebase',
    channel: input.channel || 'native',
    authInstance: input.authInstance,
    purpose: input.purpose || 'login',
    createdAt: rawSentAt
  };
}

/**
 * Serializes a pending OTP session to JSON string for durableStorage (Capacitor Preferences).
 */
export function serializeNativePendingOtpSession(
  input: PersistedNativeOtpSessionInput | null | undefined,
  nowMs: number = Date.now()
): string | null {
  const normalized = normalizePersistedNativeOtpSession(input, nowMs);
  if (!normalized) return null;
  try {
    return JSON.stringify(normalized);
  } catch {
    return null;
  }
}

/**
 * Parses and validates a raw persisted JSON string from durableStorage.
 * Enforces the 10-minute expiration window.
 */
export function parseNativePendingOtpSession(
  raw: string | null | undefined,
  nowMs: number = Date.now(),
  ttlMs: number = NATIVE_PENDING_PHONE_OTP_TTL_MS
): ParsedPendingOtpResult {
  if (!raw || typeof raw !== 'string') {
    return { session: null, expired: false, malformed: false };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { session: null, expired: false, malformed: true };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { session: null, expired: false, malformed: true };
  }

  const rawSentAt = Number(parsed.sentAt ?? parsed.createdAt);
  const rawPhone = String(parsed.phone10 || parsed.phone || '').trim();
  const parsedPhone = parseIndianMobileNumber(rawPhone);
  const verificationId = typeof parsed.verificationId === 'string' ? parsed.verificationId.trim() : '';

  if (!parsedPhone.valid || !verificationId || !Number.isFinite(rawSentAt) || rawSentAt <= 0) {
    return { session: null, expired: false, malformed: true };
  }

  if (isPendingNativeOtpSessionExpired(rawSentAt, nowMs, ttlMs)) {
    return { session: null, expired: true, malformed: false };
  }

  const session: PersistedNativeOtpSession = {
    phone10: parsedPhone.clean10,
    verificationId,
    sentAt: rawSentAt,
    phone: parsedPhone.e164,
    provider: 'firebase',
    channel: parsed.channel === 'web' ? 'web' : 'native',
    authInstance: parsed.authInstance === 'fallback' ? 'fallback' : parsed.authInstance === 'primary' ? 'primary' : undefined,
    purpose: parsed.purpose === 'profile_update' ? 'profile_update' : 'login',
    createdAt: rawSentAt
  };

  return { session, expired: false, malformed: false };
}

/**
 * Computes remaining Resend OTP cooldown seconds based on persisted sentAt timestamp.
 */
export function computeResendCooldownRemainingSeconds(
  sentAtMs: number,
  nowMs: number = Date.now(),
  cooldownSeconds: number = OTP_RESEND_COOLDOWN_SECONDS
): number {
  if (!Number.isFinite(sentAtMs) || sentAtMs <= 0 || !Number.isFinite(nowMs)) {
    return 0;
  }
  const elapsedSeconds = Math.floor(Math.max(0, nowMs - sentAtMs) / 1000);
  const remaining = cooldownSeconds - elapsedSeconds;
  if (remaining <= 0) return 0;
  return Math.min(cooldownSeconds, remaining);
}

/**
 * Decides whether LoginPage should restore the OTP-entry step from a persisted pending OTP session
 * on mount or Capacitor appStateChange -> active.
 */
export function canRestoreNativeOtpSessionForPhone(params: {
  session: PersistedNativeOtpSession | null | undefined;
  enteredIdentifier: string;
  authStep: string;
  hasCompletedAuth: boolean;
  isBusy: boolean;
  nowMs?: number;
  ttlMs?: number;
  cooldownSeconds?: number;
}): RestoreNativeOtpDecision {
  const emptyDecision: RestoreNativeOtpDecision = {
    shouldRestore: false,
    phone10: '',
    phoneE164: '',
    verificationId: '',
    resendCooldownSeconds: 0
  };

  const session = params.session;
  if (!session || !session.verificationId || !session.phone10) {
    return emptyDecision;
  }

  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? NATIVE_PENDING_PHONE_OTP_TTL_MS;
  if (isPendingNativeOtpSessionExpired(session.sentAt, nowMs, ttlMs)) {
    return emptyDecision;
  }

  const parsedPending = parseIndianMobileNumber(session.phone10);
  if (!parsedPending.valid) {
    return emptyDecision;
  }

  const eligible = shouldRestorePendingOtpSession({
    authStep: params.authStep,
    hasCompletedAuth: params.hasCompletedAuth,
    isBusy: params.isBusy,
    currentIdentifier: params.enteredIdentifier,
    pendingPhone: parsedPending.e164,
    pendingPurpose: session.purpose
  });

  if (!eligible) {
    return emptyDecision;
  }

  return {
    shouldRestore: true,
    phone10: parsedPending.clean10,
    phoneE164: parsedPending.e164,
    verificationId: session.verificationId,
    resendCooldownSeconds: computeResendCooldownRemainingSeconds(
      session.sentAt,
      nowMs,
      params.cooldownSeconds ?? OTP_RESEND_COOLDOWN_SECONDS
    )
  };
}

/**
 * Determines whether editing the identifier input should clear a persisted pending OTP session
 * for a different phone number (even before otpSent is toggled in UI state).
 */
export function shouldClearPendingSessionOnPhoneChange(params: {
  pendingPhone10: string | null | undefined;
  nextIdentifier: string;
}): boolean {
  const pending10 = (params.pendingPhone10 || '').replace(/\D/g, '').slice(-10);
  if (pending10.length !== 10) return false;

  const trimmed = (params.nextIdentifier || '').trim();
  if (!trimmed) return true;
  if (trimmed.includes('@')) return true;

  const nextDigits = trimmed.replace(/\D/g, '');
  if (!nextDigits) return true;

  // Normalize 0-prefixed or 91-prefixed input
  const normalizedNext =
    nextDigits.length === 12 && nextDigits.startsWith('91')
      ? nextDigits.slice(2)
      : nextDigits.length === 11 && nextDigits.startsWith('0')
      ? nextDigits.slice(1)
      : nextDigits;

  // If user is typing digits that are no longer a prefix/match of pending10, clear persisted OTP
  if (normalizedNext.length <= 10) {
    return !pending10.startsWith(normalizedNext);
  }
  return normalizedNext.slice(-10) !== pending10;
}

/**
 * Pure store wrapper around durableStorage (Capacitor Preferences) so persistence,
 * expiry cleanup, and clearing can be unit tested deterministically.
 */
export function createPendingOtpSessionStore(
  adapter: PendingOtpDurableAdapter,
  storageKey: string = NATIVE_PENDING_PHONE_OTP_STORAGE_KEY,
  ttlMs: number = NATIVE_PENDING_PHONE_OTP_TTL_MS
) {
  const save = (
    input: PersistedNativeOtpSessionInput,
    nowMs: number = Date.now()
  ): PersistedNativeOtpSession | null => {
    const normalized = normalizePersistedNativeOtpSession(input, nowMs);
    if (!normalized) return null;
    try {
      adapter.setItem(storageKey, JSON.stringify(normalized));
      return normalized;
    } catch {
      return null;
    }
  };

  const clear = (): void => {
    try {
      adapter.removeItem(storageKey);
    } catch {}
  };

  const readSync = (nowMs: number = Date.now()): PersistedNativeOtpSession | null => {
    let raw: string | null = null;
    try {
      raw = adapter.getItem(storageKey);
    } catch {
      return null;
    }
    const result = parseNativePendingOtpSession(raw, nowMs, ttlMs);
    if (result.expired || result.malformed) {
      clear();
      return null;
    }
    return result.session;
  };

  const readAsync = async (nowMs: number = Date.now()): Promise<PersistedNativeOtpSession | null> => {
    let raw: string | null = null;
    try {
      raw = adapter.getItemAsync ? await adapter.getItemAsync(storageKey) : adapter.getItem(storageKey);
    } catch {
      return null;
    }
    const result = parseNativePendingOtpSession(raw, nowMs, ttlMs);
    if (result.expired || result.malformed) {
      clear();
      return null;
    }
    return result.session;
  };

  return {
    save,
    clear,
    readSync,
    readAsync
  };
}

/**
 * Returns true if the Firebase Phone Auth error code indicates an unauthorized/unregistered native build.
 */
export function isNativeAppAuthorizationErrorCode(code: string | null | undefined): boolean {
  const normalized = String(code || '').trim().toLowerCase();
  return (
    normalized === 'auth/app-not-authorized' ||
    normalized === 'auth/missing-client-identifier'
  );
}

/**
 * Returns the clear user-facing error message for native app authorization failures.
 */
export function resolveNativePhoneAuthErrorMessage(
  code: string | null | undefined,
  isNativePlatform: boolean
): string | null {
  if (isNativePlatform && isNativeAppAuthorizationErrorCode(code)) {
    return NATIVE_APP_NOT_AUTHORIZED_MESSAGE;
  }
  return null;
}

/**
 * Redacts phone numbers, OTP codes (any 6+ digit run or formatted phone), and control characters
 * so breadcrumbs NEVER leak sensitive user PII or verification codes.
 */
export function sanitizeBreadcrumbToken(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!cleaned) return '';

  // Redact any sequence containing 6 or more digits (with optional +, spaces, hyphens, or parentheses)
  const redacted = cleaned.replace(/\+?\d[\d\s\-()]{4,}\d/g, '[REDACTED]');
  // Also redact bare 4-6 digit codes labeled as otp/code/pin
  const redactedLabeled = redacted.replace(/\b(otp|code|pin)\s*[:=]\s*\d{4,8}\b/gi, '$1=[REDACTED]');
  return redactedLabeled.slice(0, 120);
}

/**
 * Builds a structured, PII-free breadcrumb message for native phone OTP lifecycle steps.
 */
export function buildNativeOtpBreadcrumbMessage(
  step: NativeOtpBreadcrumbStep,
  details?: NativeOtpBreadcrumbDetails
): string {
  const parts: string[] = [`[NativePhoneOTP]`, `step=${step}`];
  const safeErrorCode = sanitizeBreadcrumbToken(details?.errorCode);
  if (safeErrorCode) {
    parts.push(`errorCode=${safeErrorCode}`);
  }
  const safeSource = sanitizeBreadcrumbToken(details?.source);
  if (safeSource) {
    parts.push(`source=${safeSource}`);
  }
  return parts.join(' ');
}

let cachedCrashlyticsPluginPromise:
  | Promise<{ log: (options: { message: string }) => Promise<void> } | null>
  | null = null;

function loadCapacitorCrashlyticsPlugin(): Promise<{ log: (options: { message: string }) => Promise<void> } | null> {
  if (!cachedCrashlyticsPluginPromise) {
    cachedCrashlyticsPluginPromise = import('@capacitor-firebase/crashlytics')
      .then((mod) => (mod?.FirebaseCrashlytics && typeof mod.FirebaseCrashlytics.log === 'function' ? mod.FirebaseCrashlytics : null))
      .catch(() => null);
  }
  return cachedCrashlyticsPluginPromise;
}

function resolveRuntimeCrashlyticsLogger(): ((message: string) => void | Promise<void>) | null {
  try {
    if (Capacitor.isNativePlatform()) {
      return async (message: string) => {
        try {
          const plugin = await loadCapacitorCrashlyticsPlugin();
          if (plugin) {
            await plugin.log({ message });
            return;
          }
        } catch {}

        try {
          const globalObj = globalThis as any;
          const capPlugins = globalObj?.Capacitor?.Plugins;
          const fallbackPlugin = capPlugins?.FirebaseCrashlytics || capPlugins?.Crashlytics;
          if (fallbackPlugin && typeof fallbackPlugin.log === 'function') {
            await fallbackPlugin.log({ message });
          }
        } catch {}
      };
    }

    const globalObj = globalThis as any;
    const capPlugins = globalObj?.Capacitor?.Plugins;
    const pluginCrashlytics = capPlugins?.FirebaseCrashlytics || capPlugins?.Crashlytics;
    if (pluginCrashlytics && typeof pluginCrashlytics.log === 'function') {
      return (message: string) => pluginCrashlytics.log({ message });
    }

    const directCrashlytics = globalObj?.FirebaseCrashlytics || globalObj?.Crashlytics;
    if (directCrashlytics && typeof directCrashlytics.log === 'function') {
      return (message: string) => {
        try {
          return directCrashlytics.log({ message });
        } catch {
          return directCrashlytics.log(message);
        }
      };
    }
  } catch {}
  return null;
}

/**
 * Emits a privacy-safe native phone OTP breadcrumb to console and to Firebase Crashlytics custom logs if available.
 * Never logs phone numbers or OTP codes.
 */
export function logNativeOtpBreadcrumb(
  step: NativeOtpBreadcrumbStep,
  details?: NativeOtpBreadcrumbDetails,
  sinks?: NativeOtpBreadcrumbSinks
): string {
  const message = buildNativeOtpBreadcrumbMessage(step, details);
  const isFailure = step === 'failed' || step === 'timeout';

  try {
    if (isFailure) {
      const warnFn = sinks?.consoleWarn ?? console.warn.bind(console);
      warnFn(message);
    } else {
      const infoFn = sinks?.consoleInfo ?? console.info.bind(console);
      infoFn(message);
    }
  } catch {}

  const crashlyticsFn = sinks?.crashlyticsLog ?? resolveRuntimeCrashlyticsLogger();
  if (crashlyticsFn) {
    try {
      const maybePromise = crashlyticsFn(message);
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        (maybePromise as Promise<void>).catch(() => {});
      }
    } catch {}
  }

  return message;
}
