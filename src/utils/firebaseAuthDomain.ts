export const PRODUCTION_APP_ORIGIN = 'https://www.smartrun.in';
export const PRODUCTION_FIREBASE_AUTH_DOMAIN = 'www.smartrun.in';
export const CAPACITOR_APK_HOSTNAME = 'app.smartrun.in';

export interface AuthDomainResolutionContext {
  configuredDomain?: string;
  isNativePlatform: boolean;
  windowHostname?: string;
  fallbackAuthDomain: string;
}

export interface PublicOriginContext {
  isNativePlatform?: boolean;
  windowOrigin?: string;
  windowHostname?: string;
}

/**
 * Strips any protocol/path from a Firebase authDomain value so both Web SDK and
 * Android FirebaseAuth.setCustomAuthDomain(...) always receive a bare hostname
 * (e.g. "www.smartrun.in").
 */
export function normalizeAuthDomainHostname(rawDomain: string): string {
  const trimmed = String(rawDomain || '').trim();
  if (!trimmed) return '';
  return trimmed
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .trim()
    .toLowerCase();
}

export function isSmartRunHost(hostname?: string): boolean {
  const host = String(hostname || '').trim().toLowerCase();
  return host === 'smartrun.in' || host === 'www.smartrun.in' || host.endsWith('.smartrun.in');
}

function isDisallowedProdAuthDomain(domain: string): boolean {
  const host = normalizeAuthDomainHostname(domain);
  return (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '10.0.2.2' ||
    host.endsWith('.firebaseapp.com') ||
    host.endsWith('.web.app') ||
    host.includes('girirajpower')
  );
}

/**
 * Resolves the canonical public SmartRun origin (`https://www.smartrun.in`) for
 * redirects, password reset links, OAuth callbacks, and share URLs across
 * native Android/iOS APK builds and web deployments.
 */
export function resolvePublicAppOrigin(ctx?: PublicOriginContext): string {
  const isNative = Boolean(ctx?.isNativePlatform);
  const origin = String(ctx?.windowOrigin || '').trim();
  const host = String(ctx?.windowHostname || '').trim().toLowerCase();

  if (
    isNative ||
    !origin ||
    origin.startsWith('capacitor://') ||
    origin.startsWith('ionic://') ||
    origin.startsWith('file://') ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '10.0.2.2' ||
    isSmartRunHost(host) ||
    host.includes('girirajpower') ||
    host.endsWith('.firebaseapp.com') ||
    host.endsWith('.run.app')
  ) {
    return PRODUCTION_APP_ORIGIN;
  }

  return PRODUCTION_APP_ORIGIN;
}

/**
 * Resolves the Firebase Auth domain so production web (`smartrun.in`, `www.smartrun.in`)
 * and native Android/iOS APK builds (`app.smartrun.in`) always use the canonical public
 * SmartRun domain (`www.smartrun.in`) rather than `*.firebaseapp.com` or `localhost`.
 */
export function resolveFirebaseAuthDomainForEnv(ctx: AuthDomainResolutionContext): string {
  const host = String(ctx.windowHostname || '').trim().toLowerCase();
  const isProdOrNative = Boolean(ctx.isNativePlatform) || isSmartRunHost(host);

  const configured = normalizeAuthDomainHostname(ctx.configuredDomain || '');
  if (configured) {
    // Reject localhost / firebaseapp.com / legacy domain overrides on native APK or smartrun.in
    if (isProdOrNative && isDisallowedProdAuthDomain(configured)) {
      return PRODUCTION_FIREBASE_AUTH_DOMAIN;
    }
    return configured;
  }

  if (isProdOrNative) {
    return PRODUCTION_FIREBASE_AUTH_DOMAIN;
  }

  return normalizeAuthDomainHostname(ctx.fallbackAuthDomain) || PRODUCTION_FIREBASE_AUTH_DOMAIN;
}

/**
 * Returns false on native APK and production smartrun.in domains so Firebase Phone Auth
 * never silently falls back to `*.firebaseapp.com` in production.
 * Only permits the project fallback authDomain on local dev / Cloud Run preview hosts.
 */
export function shouldAllowFallbackFirebaseAuthDomain(ctx: {
  isNativePlatform: boolean;
  windowHostname?: string;
}): boolean {
  if (ctx.isNativePlatform) return false;
  if (isSmartRunHost(ctx.windowHostname)) return false;
  return true;
}

/**
 * Normalizes native Android / iOS Capacitor Firebase Phone Auth error payloads
 * (which often arrive with raw FirebaseException messages or uppercase codes
 * instead of Web SDK `auth/*` codes) into standard `auth/*` error codes.
 */
export function normalizeNativeFirebaseAuthError(err: unknown): { code: string; message: string } {
  const rawCode = String((err as { code?: string } | null)?.code ?? '').trim();
  const rawMessage = String(
    (err as { message?: string } | null)?.message ?? (typeof err === 'string' ? err : '')
  ).trim();
  const lowerCode = rawCode.toLowerCase();
  const lowerMsg = rawMessage.toLowerCase();

  if (lowerCode.startsWith('auth/')) {
    return { code: lowerCode, message: rawMessage };
  }

  if (
    lowerCode.includes('missing_client_identifier') ||
    lowerMsg.includes('missing a valid app identifier') ||
    lowerMsg.includes('play integrity') ||
    lowerMsg.includes('safetynet') ||
    lowerMsg.includes('missing_client_identifier')
  ) {
    return { code: 'auth/missing-client-identifier', message: rawMessage };
  }

  if (
    lowerCode.includes('app_not_authorized') ||
    lowerMsg.includes('not authorized to use firebase authentication') ||
    lowerMsg.includes('correct package name and sha-1')
  ) {
    return { code: 'auth/app-not-authorized', message: rawMessage };
  }

  if (
    lowerCode.includes('invalid_app_credential') ||
    lowerMsg.includes('invalid_app_credential') ||
    lowerMsg.includes('invalid app credential')
  ) {
    return { code: 'auth/invalid-app-credential', message: rawMessage };
  }

  if (
    lowerCode.includes('captcha_check_failed') ||
    lowerMsg.includes('captcha') ||
    lowerMsg.includes('recaptcha')
  ) {
    return { code: 'auth/captcha-check-failed', message: rawMessage };
  }

  if (
    lowerCode.includes('invalid_verification_code') ||
    lowerMsg.includes('verification code from sms/topt is invalid') ||
    lowerMsg.includes('sms verification code used to create the phone auth credential is invalid') ||
    lowerMsg.includes('invalid verification code')
  ) {
    return { code: 'auth/invalid-verification-code', message: rawMessage };
  }

  if (
    lowerCode.includes('session_expired') ||
    lowerCode.includes('code_expired') ||
    lowerMsg.includes('sms code has expired') ||
    lowerMsg.includes('session expired')
  ) {
    return { code: 'auth/code-expired', message: rawMessage };
  }

  if (
    lowerCode.includes('too_many_requests') ||
    lowerMsg.includes('blocked all requests from this device') ||
    lowerMsg.includes('unusual activity') ||
    lowerMsg.includes('too many requests')
  ) {
    return { code: 'auth/too-many-requests', message: rawMessage };
  }

  if (lowerCode.includes('quota_exceeded') || lowerMsg.includes('quota')) {
    return { code: 'auth/quota-exceeded', message: rawMessage };
  }

  if (
    lowerCode.includes('operation_not_allowed') ||
    lowerMsg.includes('operation is not allowed') ||
    lowerMsg.includes('sms unable to be sent until this region enabled')
  ) {
    return { code: 'auth/operation-not-allowed', message: rawMessage };
  }

  if (
    lowerCode.includes('network_request_failed') ||
    lowerMsg.includes('network error') ||
    lowerMsg.includes('unable to resolve host') ||
    lowerMsg.includes('timeout')
  ) {
    return { code: 'auth/network-request-failed', message: rawMessage };
  }

  if (lowerCode.includes('invalid_phone_number') || lowerMsg.includes('invalid phone number')) {
    return { code: 'auth/invalid-phone-number', message: rawMessage };
  }

  return { code: rawCode, message: rawMessage };
}

/**
 * Determines whether the native Android Google Play Services SMS User Consent
 * listener should be armed.
 *
 * CRITICAL (BUG-ANDROID-040): Must NEVER be armed for Firebase Phone Auth (`provider !== 'custom_sms'`),
 * because `SmsRetriever.startSmsUserConsent(null)` shares the `SMS_RETRIEVED_ACTION` broadcast with
 * Firebase Auth's internal `SmsBroadcastReceiver` and sends `EXTRA_SMS_MESSAGE = null`, crashing
 * Firebase Auth inside `java.util.regex.Matcher.reset(null)` on the Android main thread.
 * Firebase Phone Auth handles native SMS auto-retrieval internally via `phoneVerificationCompleted`.
 */
export function shouldArmNativeSmsConsent(params: {
  authStep: string;
  isPhone: boolean;
  otpSent: boolean;
  showSecondField: boolean;
  otpAttemptId: number;
  provider?: 'firebase' | 'custom_sms';
}): boolean {
  if ((params.provider ?? 'firebase') === 'firebase') {
    return false;
  }
  return (
    params.authStep === 'primary' &&
    params.isPhone &&
    params.otpSent &&
    params.showSecondField &&
    params.otpAttemptId > 0
  );
}

/**
 * Generates a unique virgin child DOM slot ID under the reCAPTCHA host container
 * so Google reCAPTCHA never sees a previously rendered DOM element on retries or resends.
 */
export function buildRecaptchaSlotId(baseContainerId: string, sequence: number): string {
  const safeBase = String(baseContainerId || 'recaptcha-container')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '') || 'recaptcha-container';
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `${safeBase}-slot-${safeSeq}`;
}

/**
 * Detects Google reCAPTCHA / Firebase Web SDK duplicate-element render errors
 * so the service can automatically allocate a fresh virgin DOM slot and retry once.
 */
export function isRecaptchaAlreadyRenderedError(err: unknown): boolean {
  const msg = String(
    (err as { message?: string } | null)?.message ?? err ?? ''
  ).toLowerCase();
  return (
    msg.includes('already been rendered') ||
    msg.includes('already rendered') ||
    msg.includes('recaptcha-already-rendered')
  );
}

export interface ParsedIndianMobile {
  valid: boolean;
  clean10: string;
  e164: string;
  error?: string;
}

/**
 * Strictly parses and validates an Indian mobile number.
 * Accepts 10 digits ([6-9]XXXXXXXXX), 11 digits with leading 0, or 12 digits with 91/+91.
 * Rejects overlong numbers (e.g. 13+ digits) and non-Indian prefixes instead of silently
 * truncating to a different user's phone number.
 */
export function parseIndianMobileNumber(raw: string): ParsedIndianMobile {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      clean10: '',
      e164: '',
      error: 'Please enter your 10-digit mobile number.',
    };
  }

  // Reject strings containing letters (e.g. emails or malformed input)
  if (/[a-zA-Z@]/.test(trimmed)) {
    return {
      valid: false,
      clean10: '',
      e164: '',
      error: 'Please enter a valid 10-digit Indian mobile number.',
    };
  }

  const digits = trimmed.replace(/\D/g, '');
  let clean10 = '';

  if (digits.length === 10) {
    clean10 = digits;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    clean10 = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    clean10 = digits.slice(2);
  } else {
    return {
      valid: false,
      clean10: '',
      e164: '',
      error: 'Please enter a valid 10-digit Indian mobile number.',
    };
  }

  if (!/^[6-9]\d{9}$/.test(clean10)) {
    return {
      valid: false,
      clean10: '',
      e164: '',
      error: 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
    };
  }

  return {
    valid: true,
    clean10,
    e164: `+91${clean10}`,
  };
}

/**
 * Returns true if an active OTP session must be invalidated because the user edited
 * the login identifier away from the phone number the OTP was originally sent to.
 */
export function shouldResetOtpSessionOnIdentifierChange(params: {
  otpSent: boolean;
  sentToPhone: string;
  nextIdentifier: string;
}): boolean {
  if (!params.otpSent) return false;
  const sentClean10 = String(params.sentToPhone || '').replace(/\D/g, '').slice(-10);
  const nextParsed = parseIndianMobileNumber(params.nextIdentifier);
  if (!nextParsed.valid || !sentClean10) {
    return true;
  }
  return nextParsed.clean10 !== sentClean10;
}

/**
 * Determines whether a persisted pending OTP session (from localStorage or native
 * SharedPreferences) should be restored into LoginPage UI.
 * Prevents background window.focus events from clobbering active verification,
 * overriding a different identifier the user typed, or leaking profile-update OTPs.
 */
export function shouldRestorePendingOtpSession(params: {
  authStep: string;
  hasCompletedAuth: boolean;
  isBusy: boolean;
  currentIdentifier: string;
  pendingPhone: string;
  pendingPurpose?: 'login' | 'profile_update';
}): boolean {
  if (params.authStep !== 'primary') return false;
  if (params.hasCompletedAuth || params.isBusy) return false;
  if (params.pendingPurpose === 'profile_update') return false;

  const pendingParsed = parseIndianMobileNumber(params.pendingPhone);
  if (!pendingParsed.valid) return false;

  const trimmedCurrent = String(params.currentIdentifier || '').trim();
  if (!trimmedCurrent) {
    return true;
  }

  // Never hijack if the user has started typing an email or a different phone number
  if (trimmedCurrent.includes('@')) {
    return false;
  }
  const currentParsed = parseIndianMobileNumber(trimmedCurrent);
  if (!currentParsed.valid) {
    return false;
  }
  return currentParsed.clean10 === pendingParsed.clean10;
}

export function isExpiredOtpErrorCode(code: string): boolean {
  const c = String(code || '').toLowerCase();
  return c === 'auth/code-expired' || c === 'auth/session-expired';
}

export function isRateLimitErrorCode(code: string): boolean {
  const c = String(code || '').toLowerCase();
  return c === 'auth/too-many-requests' || c === 'auth/quota-exceeded';
}

export const NATIVE_SLOW_SEND_NOTICE_MS = 15000;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const NATIVE_SLOW_SEND_INFO_MESSAGE =
  'Still sending... a verification page may open, please complete it.';
export const RATE_LIMIT_ERROR_MESSAGE =
  'Too many attempts. Please wait 15-30 minutes and try again, or sign in with Google.';
export const OTP_TIMEOUT_HINT =
  'If you did not get the SMS, check network/DND and try again after a minute.';

export type RecaptchaDisplayMode = 'invisible' | 'visible';
export type RecaptchaWidgetStatus = 'idle' | 'loading' | 'ready' | 'verified' | 'expired' | 'error';

export const DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID = 'recaptcha-container';
export const DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID = 'login-visible-recaptcha-container';

/**
 * Resolves the active DOM host container ID for Firebase RecaptchaVerifier so
 * invisible (hidden) and visible (inline box) verifiers stay isolated in separate
 * containers present in the DOM at the same time.
 */
export function resolveRecaptchaContainerId(
  mode: RecaptchaDisplayMode,
  customContainerId?: string
): string {
  const trimmed = String(customContainerId || '').trim();
  if (mode === 'visible') {
    if (!trimmed || trimmed === DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID) {
      return DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID;
    }
    return trimmed;
  }
  return trimmed || DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID;
}

/**
 * Determines whether a web OTP dispatch failure in hidden/invisible mode should
 * automatically reveal the inline visible reCAPTCHA box so the user can manually
 * complete device verification.
 */
export function shouldEscalateToVisibleRecaptcha(params: {
  errorCode?: string;
  errorMessage?: string;
  currentMode: RecaptchaDisplayMode;
  isNativePlatform: boolean;
}): boolean {
  if (params.isNativePlatform) return false;
  if (params.currentMode === 'visible') return false;

  const code = String(params.errorCode || '').toLowerCase();
  const msg = String(params.errorMessage || '').toLowerCase();

  if (
    code === 'auth/unauthorized-domain' ||
    code === 'auth/invalid-phone-number' ||
    code === 'auth/missing-phone-number' ||
    code === 'auth/too-many-requests' ||
    code === 'auth/quota-exceeded' ||
    code === 'auth/operation-not-allowed'
  ) {
    return false;
  }

  return (
    code === 'auth/captcha-check-failed' ||
    code === 'auth/invalid-app-credential' ||
    code === 'auth/internal-error' ||
    msg.includes('recaptcha') ||
    msg.includes('captcha') ||
    msg.includes('timed out waiting for google recaptcha')
  );
}

/**
 * Checks whether the login form may proceed to dispatch OTP given the current
 * captcha visibility mode and verification status.
 */
export function canSubmitWithVisibleRecaptcha(params: {
  captchaMode: RecaptchaDisplayMode;
  captchaStatus: RecaptchaWidgetStatus;
  isNativePlatform: boolean;
}): boolean {
  if (params.isNativePlatform) return true;
  if (params.captchaMode === 'invisible') return true;
  return params.captchaStatus === 'verified';
}

export const VERIFIED_FIREBASE_PHONE_PROOF_TTL_MS = 5 * 60 * 1000;
export const FRESH_OTP_FLOW_CLOCK_SKEW_MS = 15 * 1000;

export interface VerifiedFirebasePhoneProofLike {
  phone: string;
  verifiedAt: number;
  firebaseIdToken?: string;
}

/**
 * Safely parses a timestamp (epoch ms, epoch seconds, or ISO/RFC date string) into epoch milliseconds.
 */
export function parseTimestampMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    // Values below 1e12 are Unix seconds (e.g. Firebase JWT auth_time)
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric < 1e12 ? numeric * 1000 : numeric;
      }
      return null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

/**
 * Checks whether a cached verified Firebase phone proof matches the requested phone
 * and is still fresh within the verification TTL window.
 */
export function isRecentFirebasePhoneProofValid(
  proof: VerifiedFirebasePhoneProofLike | null | undefined,
  targetPhone: string,
  nowMs: number = Date.now(),
  ttlMs: number = VERIFIED_FIREBASE_PHONE_PROOF_TTL_MS
): boolean {
  if (!proof || !proof.phone || !proof.verifiedAt) return false;
  const proofClean10 = String(proof.phone).replace(/\D/g, '').slice(-10);
  const targetClean10 = String(targetPhone || '').replace(/\D/g, '').slice(-10);
  if (!proofClean10 || proofClean10.length !== 10 || proofClean10 !== targetClean10) {
    return false;
  }
  const age = nowMs - Number(proof.verifiedAt);
  return age >= -FRESH_OTP_FLOW_CLOCK_SKEW_MS && age <= ttlMs;
}

/**
 * Determines whether an already signed-in Firebase user (e.g. from Android Play Services
 * instant verification or SMS auto-retrieval) was freshly authenticated for the active OTP flow,
 * preventing both false "Verification session expired" errors and stale-session reuse.
 */
export function isFreshFirebaseUserForOtpFlow(params: {
  userPhone?: string | null;
  targetPhone: string;
  lastSignInTime?: unknown;
  flowStartedAtMs: number;
  nowMs?: number;
  ttlMs?: number;
}): boolean {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? VERIFIED_FIREBASE_PHONE_PROOF_TTL_MS;
  const flowStartedAtMs = Number(params.flowStartedAtMs || 0);
  if (flowStartedAtMs <= 0 || nowMs - flowStartedAtMs > ttlMs) {
    return false;
  }
  const userClean10 = String(params.userPhone || '').replace(/\D/g, '').slice(-10);
  const targetClean10 = String(params.targetPhone || '').replace(/\D/g, '').slice(-10);
  if (!userClean10 || userClean10.length !== 10 || userClean10 !== targetClean10) {
    return false;
  }
  const lastSignInMs = parseTimestampMs(params.lastSignInTime);
  if (lastSignInMs === null) {
    return false;
  }
  return (
    lastSignInMs >= flowStartedAtMs - FRESH_OTP_FLOW_CLOCK_SKEW_MS &&
    nowMs - lastSignInMs <= ttlMs
  );
}

export type VerifyOtpStrategy =
  | 'in_flight_native'
  | 'cached_proof'
  | 'native_verification_id'
  | 'web_confirmation_result'
  | 'web_verification_id'
  | 'fresh_current_user'
  | 'expired';

/**
 * Resolves the safest verification path when the user submits a 6-digit OTP code.
 * Ensures an in-flight or just-completed native auto-verification or persisted Web
 * verificationId is always honored instead of throwing a false session-expired error.
 */
export function resolveVerifyOtpStrategy(state: {
  hasInFlightNative: boolean;
  hasValidCachedProof: boolean;
  hasNativeVerificationId: boolean;
  hasWebConfirmationResult: boolean;
  hasWebVerificationId: boolean;
  hasFreshCurrentUser: boolean;
}): VerifyOtpStrategy {
  if (state.hasInFlightNative) return 'in_flight_native';
  if (state.hasValidCachedProof) return 'cached_proof';
  if (state.hasNativeVerificationId) return 'native_verification_id';
  if (state.hasWebConfirmationResult) return 'web_confirmation_result';
  if (state.hasWebVerificationId) return 'web_verification_id';
  if (state.hasFreshCurrentUser) return 'fresh_current_user';
  return 'expired';
}

/**
 * Detects whether the mobile soft keyboard is open across both overlay keyboards
 * (where only visualViewport shrinks) and Android WebView adjustResize keyboards
 * (where both window.innerHeight and visualViewport.height shrink together).
 */
export function detectMobileKeyboardOpen(params: {
  viewportWidth: number;
  windowInnerHeight: number;
  visualViewportHeight?: number | null;
  baselineHeight: number;
  isInputFocused: boolean;
}): boolean {
  if (params.viewportWidth >= 640) {
    return false;
  }
  const innerH = Math.max(0, Number(params.windowInnerHeight) || 0);
  const vvH =
    typeof params.visualViewportHeight === 'number' && params.visualViewportHeight > 0
      ? params.visualViewportHeight
      : innerH;
  const currentHeight = Math.min(innerH || vvH, vvH || innerH);
  const baseline = Math.max(Number(params.baselineHeight) || 0, currentHeight);

  if (baseline > 0) {
    const heightDrop = baseline - currentHeight;
    if (heightDrop >= 120 || currentHeight < baseline * 0.82) {
      return true;
    }
  }

  return Boolean(params.isInputFocused);
}

/**
 * Under the SmartRun Android app, hides secondary login buttons (Google & Passkey)
 * while the soft keyboard is open on the primary login step so only the typing area
 * remains above the keyboard.
 */
export function shouldHideAndroidKeyboardExtras(params: {
  isAndroidApp: boolean;
  isKeyboardOpen: boolean;
  authStep: string;
}): boolean {
  return Boolean(params.isAndroidApp && params.isKeyboardOpen && params.authStep === 'primary');
}

/**
 * On any mobile viewport (< 640px, both Android app and mobile web) where the soft
 * keyboard is open on the primary login step, hides Google, Passkey, and the Terms
 * agreement line beneath the keyboard so only the typing area and Sign In button
 * sit above the keyboard while keeping the SmartRun hero text visible.
 */
export function shouldHideMobileKeyboardExtras(params: {
  isKeyboardOpen: boolean;
  authStep: string;
}): boolean {
  return Boolean(params.isKeyboardOpen && params.authStep === 'primary');
}

/**
 * Computes the vertical keyboard inset (in px) when a mobile browser uses an overlay
 * keyboard (visualViewport.height shrinks while window.innerHeight stays unchanged).
 * Returns 0 on desktop (>= 640px) or when Android adjustResize already shrank innerHeight.
 */
export function computeMobileKeyboardInset(params: {
  viewportWidth: number;
  windowInnerHeight: number;
  visualViewportHeight?: number | null;
}): number {
  if (params.viewportWidth >= 640) {
    return 0;
  }
  const innerH = Math.max(0, Number(params.windowInnerHeight) || 0);
  const vvH =
    typeof params.visualViewportHeight === 'number' && params.visualViewportHeight > 0
      ? params.visualViewportHeight
      : innerH;
  const inset = innerH - vvH;
  return inset >= 100 ? Math.round(inset) : 0;
}

export interface MobileCardKeyboardLayout {
  isRealPhoneKeyboardOpen: boolean;
  /** Always 0 now that the mobile login wrapper pins directly to visualViewport height/offsetTop */
  cardTranslateY: number;
  /** Additional max-height allowance (px) — 0 when using direct visualViewport sizing */
  tuckedExtrasHeight: number;
  /** Exact visualViewport top offset (px) to counter OS browser viewport panning on overlay keyboards */
  containerTopPx: number;
  /** Exact visible height (px) above the keyboard when open on mobile (< 640px), or null when closed/desktop */
  containerHeightPx: number | null;
  /** Strict card max-height (px) guaranteeing the card never pushes inputs under the status bar */
  cardMaxHeightPx: number | null;
  /** Collapses Google/Passkey/Terms while the real phone keyboard is actively open on primary step */
  collapseExtras: boolean;
}

/**
 * Computes mobile login container & card positioning using visualViewport directly
 * (never negative CSS translateY) so:
 * - On Web (desktop or mobile preview where no physical soft keyboard shrinks the viewport),
 *   Google, Passkey, and the Terms agreement line are ALWAYS visible on screen.
 * - On a real phone (both Android adjustResize and overlay keyboards like SwiftKey / iOS Safari),
 *   the login container pins 1-to-1 to `[offsetTop .. offsetTop + visibleHeight]`:
 *   - Bottom of white card sits FLUSH against the top edge of the keyboard (zero yellow gap).
 *   - Top of white card is capped below the status bar + compact SmartRun brand (typing box never leaves screen).
 *   - Secondary buttons (Google, Passkey, Terms) collapse while typing on primary step and reappear on keyboard close.
 */
export function computeMobileCardKeyboardLayout(params: {
  viewportWidth: number;
  windowInnerHeight: number;
  visualViewportHeight?: number | null;
  visualViewportOffsetTop?: number | null;
  baselineHeight: number;
  extrasHeight: number;
  authStep: string;
}): MobileCardKeyboardLayout {
  if (params.viewportWidth >= 640) {
    return {
      isRealPhoneKeyboardOpen: false,
      cardTranslateY: 0,
      tuckedExtrasHeight: 0,
      containerTopPx: 0,
      containerHeightPx: null,
      cardMaxHeightPx: null,
      collapseExtras: false,
    };
  }

  const innerH = Math.max(0, Number(params.windowInnerHeight) || 0);
  const vvH =
    typeof params.visualViewportHeight === 'number' && params.visualViewportHeight > 0
      ? params.visualViewportHeight
      : innerH;
  const currentHeight = Math.min(innerH || vvH, vvH || innerH);
  const baseline = Math.max(Number(params.baselineHeight) || 0, currentHeight);

  const heightDrop = baseline > 0 ? baseline - currentHeight : 0;
  const isRealPhoneKeyboardOpen =
    baseline > 0 && (heightDrop >= 120 || currentHeight < baseline * 0.82);

  if (!isRealPhoneKeyboardOpen) {
    return {
      isRealPhoneKeyboardOpen: false,
      cardTranslateY: 0,
      tuckedExtrasHeight: 0,
      containerTopPx: 0,
      containerHeightPx: null,
      cardMaxHeightPx: null,
      collapseExtras: false,
    };
  }

  const rawOffsetTop =
    typeof params.visualViewportOffsetTop === 'number' && Number.isFinite(params.visualViewportOffsetTop)
      ? Math.max(0, Math.round(params.visualViewportOffsetTop))
      : 0;
  const clampedVisibleHeight = Math.max(240, Math.round(currentHeight));
  // Reserve 84px at the top for status bar + back chevron + compact SmartRun brand
  const cardMaxHeightPx = Math.max(180, clampedVisibleHeight - 84);

  return {
    isRealPhoneKeyboardOpen: true,
    cardTranslateY: 0,
    tuckedExtrasHeight: 0,
    containerTopPx: rawOffsetTop,
    containerHeightPx: clampedVisibleHeight,
    cardMaxHeightPx,
    collapseExtras: params.authStep === 'primary',
  };
}


