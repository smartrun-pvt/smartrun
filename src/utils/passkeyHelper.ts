/**
 * Shared pure WebAuthn / Passkey helpers used across both server.ts and client components.
 * Supports Web Browsers (Chrome, Safari, Edge, Firefox) AND Native Android Credential Manager.
 */

export const ANDROID_APP_PACKAGE = 'in.smartrun.app';
export const PRODUCTION_RP_ID = 'smartrun.in';
export const PRODUCTION_WEB_ORIGINS = [
  'https://www.smartrun.in',
  'https://smartrun.in',
  'https://app.smartrun.in',
] as const;

/**
 * Verified SHA-256 signing certificate fingerprints from public/.well-known/assetlinks.json.
 * Used to compute valid `android:apk-key-hash:<base64url>` origins for Android Credential Manager.
 */
export const ANDROID_CERT_SHA256_FINGERPRINTS: readonly string[] = [
  '83:35:6B:EA:95:7A:69:7A:BB:7D:A4:4F:C3:B1:96:AE:7A:9F:65:CC:46:00:56:52:FA:12:42:6B:CC:F2:A7:DE',
  '23:B9:84:0D:7F:F5:08:E9:87:61:C5:F5:9C:B6:2C:22:60:75:30:27:68:20:1B:D6:B9:A0:EA:94:C9:D4:06:8C',
  '14:6D:E9:7D:0C:6D:77:E5:EE:DE:28:B6:F0:4B:92:47:FD:B3:36:CF:BE:0C:F0:7C:1E:58:E6:C3:FF:11:EB:7B',
  '91:E1:44:1D:A9:F0:1B:BA:B7:7E:33:E5:14:7C:A6:AE:7E:5B:0A:ED:AB:EC:C2:6F:DD:0E:DF:C6:84:72:7A:E5',
  'DB:D8:FC:92:9D:5C:47:E2:0C:1F:D3:58:EE:91:C4:85:AB:3A:CB:33:CD:09:6F:B4:7A:1D:6B:B7:64:85:00:3A',
];

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;

    out += BASE64URL_ALPHABET[b0 >> 2];
    out += BASE64URL_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (hasB1) {
      out += BASE64URL_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    }
    if (hasB2) {
      out += BASE64URL_ALPHABET[b2 & 0x3f];
    }
  }
  return out;
}

/**
 * Convert a colon-separated SHA-256 hex certificate fingerprint (from assetlinks.json)
 * into the Android Credential Manager WebAuthn origin format:
 * `android:apk-key-hash:<base64url-without-padding>`
 */
export function hexSha256ToAndroidApkKeyHashOrigin(hexFingerprint: string): string {
  const cleanHex = String(hexFingerprint || '').replace(/[^0-9a-fA-F]/g, '');
  if (cleanHex.length !== 64) {
    throw new Error(`Invalid SHA-256 fingerprint length: expected 64 hex chars, got ${cleanHex.length}`);
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(cleanHex.slice(i * 2, i * 2 + 2), 16);
  }
  return `android:apk-key-hash:${bytesToBase64Url(bytes)}`;
}

/**
 * Compute all trusted `android:apk-key-hash:...` origins from built-in and optional extra fingerprints.
 */
export function getAndroidApkKeyHashOrigins(extraFingerprints: string[] = []): string[] {
  const all = [...ANDROID_CERT_SHA256_FINGERPRINTS, ...extraFingerprints];
  const seen = new Set<string>();
  const origins: string[] = [];
  for (const fp of all) {
    try {
      const origin = hexSha256ToAndroidApkKeyHashOrigin(fp);
      if (!seen.has(origin)) {
        seen.add(origin);
        origins.push(origin);
      }
    } catch {
      // Ignore malformed fingerprint entry
    }
  }
  return origins;
}

export interface ResolveWebAuthnRpParams {
  host?: string;
  forwardedHost?: string;
  origin?: string;
  isNativeAndroid?: boolean;
  extraAndroidFingerprints?: string[];
}

export interface ResolvedWebAuthnRpConfig {
  rpID: string;
  expectedRPIDs: string[];
  expectedOrigins: string[];
}

function parseHostnameFromOrigin(origin?: string): { hostname: string; normalizedOrigin: string } | null {
  if (!origin || typeof origin !== 'string') return null;
  const trimmed = origin.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    return {
      hostname: parsed.hostname.toLowerCase(),
      normalizedOrigin: parsed.origin,
    };
  } catch {
    return null;
  }
}

function stripPort(hostHeader?: string): string {
  if (!hostHeader) return '';
  const first = String(hostHeader).split(',')[0].trim();
  return first.split(':')[0].toLowerCase();
}

/**
 * Resolves the authoritative WebAuthn Relying Party ID (`rpID`) and allowed `expectedOrigins`
 * for both Web Browsers (including Cloud Run / reverse proxies / localhost) and Native Android App.
 */
export function resolveWebAuthnRpConfig(params: ResolveWebAuthnRpParams): ResolvedWebAuthnRpConfig {
  const androidOrigins = getAndroidApkKeyHashOrigins(params.extraAndroidFingerprints);
  const originSet = new Set<string>([
    ...PRODUCTION_WEB_ORIGINS,
    ...androidOrigins,
  ]);
  const rpIdSet = new Set<string>();

  const parsedOrigin = parseHostnameFromOrigin(params.origin);
  const rawOrigin = String(params.origin || '').trim();
  const isCapacitorWebViewOrigin =
    rawOrigin === 'https://app.smartrun.in' ||
    rawOrigin === 'https://localhost' ||
    rawOrigin === 'http://localhost' ||
    rawOrigin.startsWith('capacitor://') ||
    rawOrigin.startsWith('ionic://') ||
    rawOrigin.startsWith('android:apk-key-hash:');

  const forwardedHostClean = stripPort(params.forwardedHost);
  const hostClean = stripPort(params.host);

  let rpID = PRODUCTION_RP_ID;

  if (params.isNativeAndroid || isCapacitorWebViewOrigin) {
    // Native Android Credential Manager validates against https://smartrun.in/.well-known/assetlinks.json
    rpID = PRODUCTION_RP_ID;
    rpIdSet.add(PRODUCTION_RP_ID);
    rpIdSet.add('www.smartrun.in');
  } else if (parsedOrigin) {
    const oHost = parsedOrigin.hostname;
    originSet.add(parsedOrigin.normalizedOrigin);

    if (oHost === 'smartrun.in' || oHost.endsWith('.smartrun.in')) {
      rpID = PRODUCTION_RP_ID;
      rpIdSet.add(PRODUCTION_RP_ID);
      rpIdSet.add('www.smartrun.in');
      originSet.add(`https://${oHost}`);
    } else if (oHost === 'localhost' || oHost === '127.0.0.1') {
      rpID = oHost;
      rpIdSet.add(oHost);
      rpIdSet.add('localhost');
      originSet.add('http://localhost:3000');
      originSet.add('http://127.0.0.1:3000');
      originSet.add('https://localhost:3000');
    } else {
      // Cloud Run preview (*.run.app), staging, or custom domains:
      // Browser WebAuthn requires rpID to match or be a registrable suffix of the page origin hostname.
      rpID = oHost;
      rpIdSet.add(oHost);
      originSet.add(`https://${oHost}`);
      originSet.add(`http://${oHost}`);
    }
  } else {
    const effectiveHost = forwardedHostClean || hostClean || 'www.smartrun.in';
    if (effectiveHost === 'smartrun.in' || effectiveHost.endsWith('.smartrun.in')) {
      rpID = PRODUCTION_RP_ID;
      rpIdSet.add(PRODUCTION_RP_ID);
      rpIdSet.add('www.smartrun.in');
    } else if (effectiveHost === 'localhost' || effectiveHost === '127.0.0.1') {
      rpID = effectiveHost;
      rpIdSet.add(effectiveHost);
      rpIdSet.add('localhost');
      originSet.add('http://localhost:3000');
      originSet.add('http://127.0.0.1:3000');
    } else {
      rpID = effectiveHost;
      rpIdSet.add(effectiveHost);
      originSet.add(`https://${effectiveHost}`);
    }
  }

  if (rawOrigin && !originSet.has(rawOrigin)) {
    originSet.add(rawOrigin);
  }

  rpIdSet.add(rpID);

  return {
    rpID,
    expectedRPIDs: Array.from(rpIdSet),
    expectedOrigins: Array.from(originSet),
  };
}

/**
 * Decode a base64url string (such as WebAuthn `response.response.userHandle`) to UTF-8 text.
 * Returns empty string if input is empty or invalid.
 */
export function decodeBase64UrlToUtf8(base64url?: string | null): string {
  if (!base64url || typeof base64url !== 'string') return '';
  try {
    const normalized = base64url.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(padded, 'base64').toString('utf8');
    }
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder().decode(bytes);
    }
    return '';
  } catch {
    return '';
  }
}

export interface FormattedPasskeyError {
  message: string | null;
  isCancelled: boolean;
}

/**
 * Translates raw browser WebAuthn and Android Credential Manager exceptions into
 * clear, actionable user-facing messages (never silently hiding real failures).
 */
export function formatPasskeyError(
  err: unknown,
  options?: { isNativeApp?: boolean; mode?: 'login' | 'register'; elapsedMs?: number }
): FormattedPasskeyError {
  const isNativeApp = Boolean(options?.isNativeApp);
  const mode = options?.mode || 'login';
  const elapsedMs = typeof options?.elapsedMs === 'number' ? options.elapsedMs : 1000;

  const anyErr = err as {
    name?: string;
    code?: string;
    message?: string;
    isCancelled?: boolean;
    noCredential?: boolean;
    domError?: string;
  } | null;

  const name = String(anyErr?.name || '');
  const code = String(anyErr?.code || '');
  const domError = String(anyErr?.domError || '');
  const message = String(anyErr?.message || '');
  const lowerMsg = message.toLowerCase();
  const lowerName = name.toLowerCase();
  const lowerDom = domError.toLowerCase();

  const matchesDom = (shortName: string, snakeName: string) =>
    lowerName === shortName ||
    lowerName.includes(snakeName) ||
    lowerDom === shortName ||
    lowerDom.includes(snakeName);

  // Explicit native cancellation or AbortError
  if (
    anyErr?.isCancelled === true ||
    matchesDom('aborterror', 'abort_error') ||
    code === 'USER_CANCELLED' ||
    lowerMsg.includes('user cancelled') ||
    lowerMsg.includes('user canceled') ||
    lowerMsg.includes('cancellationexception')
  ) {
    return { message: null, isCancelled: true };
  }

  // Explicit network / server timeout (distinct from WebAuthn NotAllowedError "...either timed out or was not allowed")
  if (
    code === 'NETWORK_TIMEOUT' ||
    lowerName === 'timeouterror' ||
    (!matchesDom('notallowederror', 'not_allowed_error') &&
      (lowerMsg.includes('timed out') || lowerMsg.includes('timeout')))
  ) {
    return {
      message: isNativeApp
        ? 'Passkey request timed out while contacting SmartRun servers. Check your internet connection and try again.'
        : 'Passkey request timed out. Please check your internet connection and try again.',
      isCancelled: false,
    };
  }

  // Network / CORS connectivity failure (common when Android WebView cannot reach backend)
  if (
    lowerMsg.includes('failed to fetch') ||
    lowerMsg.includes('networkerror') ||
    lowerMsg.includes('load failed') ||
    lowerMsg.includes('network request failed')
  ) {
    return {
      message: isNativeApp
        ? 'Could not reach the SmartRun server to verify passkey. Check your internet connection and ensure the latest server update is deployed.'
        : 'Could not reach the SmartRun server. Please check your internet connection and try again.',
      isCancelled: false,
    };
  }

  // Android Credential Manager: No passkey stored on device for this domain
  if (
    anyErr?.noCredential === true ||
    code === 'NO_CREDENTIAL' ||
    lowerMsg.includes('nocredentialexception') ||
    lowerMsg.includes('no credentials available') ||
    lowerMsg.includes('no passkey found')
  ) {
    return {
      message:
        'No passkey is saved on this device yet. Sign in once with Mobile OTP or Google, then add a passkey in Profile → Security → Passkey.',
      isCancelled: false,
    };
  }

  // Android Credential Manager provider / Google Password Manager unavailable
  if (
    code === 'PROVIDER_UNAVAILABLE' ||
    code === 'NO_CREATE_OPTION' ||
    lowerMsg.includes('providerconfigurationexception') ||
    lowerMsg.includes('nocreateoptionexception') ||
    lowerMsg.includes('no create options available') ||
    lowerMsg.includes('no credential manager')
  ) {
    return {
      message:
        'Google Password Manager / Passkey service is unavailable on this device. Enable Google Password Manager, Google Play Services, and a device screen lock in Android Settings.',
      isCancelled: false,
    };
  }

  if (
    lowerMsg.includes('assetlinks') ||
    lowerMsg.includes('digital asset') ||
    lowerMsg.includes('incoming request cannot be validated') ||
    lowerMsg.includes('calling app') ||
    lowerMsg.includes('rp id') ||
    matchesDom('securityerror', 'security_error')
  ) {
    return {
      message: isNativeApp
        ? 'Android could not verify the app signature with smartrun.in Digital Asset Links. Passkeys require a signed release/Play Store build whose SHA-256 fingerprint is registered on smartrun.in.'
        : 'Passkey security domain check failed on this URL. Please open https://www.smartrun.in directly in your browser and try again.',
      isCancelled: false,
    };
  }

  // Duplicate passkey already exists on this device during registration
  if (
    matchesDom('invalidstateerror', 'invalid_state_error') ||
    lowerMsg.includes('already registered') ||
    lowerMsg.includes('authenticator was previously registered')
  ) {
    return {
      message: 'A passkey for your SmartRun account is already saved on this device.',
      isCancelled: false,
    };
  }

  // Unsupported browser / embedded WebView / missing HTTPS
  if (
    matchesDom('notsupportederror', 'not_supported_error') ||
    code === 'NOT_SUPPORTED' ||
    lowerMsg.includes('not supported') ||
    lowerMsg.includes('publickey-credentials') ||
    lowerMsg.includes('permissions policy') ||
    lowerMsg.includes('feature is not enabled in this document')
  ) {
    return {
      message: isNativeApp
        ? 'Native passkey bridge is unavailable in this APK build. Please rebuild/update the SmartRun app or sign in with Mobile OTP / Google.'
        : 'Passkeys are blocked in this embedded view or unsupported browser. Open https://www.smartrun.in directly in Chrome, Safari, or Edge.',
      isCancelled: false,
    };
  }

  // Browser or Android NotAllowedError:
  // If it returned almost immediately (< 350ms), the platform rejected it without showing a prompt.
  if (matchesDom('notallowederror', 'not_allowed_error')) {
    if (elapsedMs < 350) {
      return {
        message: isNativeApp
          ? mode === 'register'
            ? 'Android blocked passkey creation for this app build. Make sure Google Password Manager and a screen lock are enabled, and install a signed SmartRun release build.'
            : 'Android could not open the passkey prompt. Ensure a passkey is saved under Profile → Security → Passkey and Google Password Manager is enabled.'
          : mode === 'register'
            ? 'Your browser blocked passkey creation on this window. Open https://www.smartrun.in in a regular browser tab and ensure screen lock / biometrics is enabled.'
            : 'Passkey prompt could not open here. Make sure you have created a passkey under Profile → Security → Passkey, or open https://www.smartrun.in directly.',
        isCancelled: false,
      };
    }
    // User explicitly dismissed or timed out the biometric sheet after it opened
    if (mode === 'register') {
      return {
        message: 'Passkey setup was cancelled or timed out. Tap + to try again.',
        isCancelled: true,
      };
    }
    return { message: null, isCancelled: true };
  }

  return {
    message:
      message ||
      (mode === 'register'
        ? 'Could not register passkey on this device. Please try again.'
        : 'Could not complete passkey sign-in. Please try again or use OTP / Google.'),
    isCancelled: false,
  };
}

export const MAX_PASSKEY_NAME_LENGTH = 60;

export interface SanitizedPasskeyNameResult {
  valid: boolean;
  name: string;
  error?: string;
}

/**
 * Validates and normalizes a user-supplied custom passkey name for both client and server.
 * Strips control characters, collapses repeated whitespace, and enforces 1..60 character bounds.
 */
export function sanitizePasskeyDeviceName(raw: unknown): SanitizedPasskeyNameResult {
  if (typeof raw !== 'string') {
    return { valid: false, name: '', error: 'Please enter a valid passkey name.' };
  }
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return { valid: false, name: '', error: 'Passkey name cannot be empty.' };
  }
  if (cleaned.length > MAX_PASSKEY_NAME_LENGTH) {
    return {
      valid: false,
      name: cleaned.slice(0, MAX_PASSKEY_NAME_LENGTH),
      error: `Passkey name must be ${MAX_PASSKEY_NAME_LENGTH} characters or fewer.`,
    };
  }
  return { valid: true, name: cleaned };
}

export interface StoredPasskeyRecord {
  id: string;
  publicKey: string;
  userId: string;
  counter: number;
  createdAt: string;
  userName?: string;
  userEmail?: string;
  userPhone?: string;
  transports?: string[];
  deviceName?: string;
  lastUsedAt?: string;
  updatedAt?: string;
}

/**
 * Strips every `undefined` field and normalizes values so Firestore `setDoc()`
 * never throws `Unsupported field value: undefined` when saving phone-only or email-only passkeys.
 */
export function sanitizePasskeyRecordForStorage(raw: Partial<StoredPasskeyRecord> | null | undefined): StoredPasskeyRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const publicKey = typeof raw.publicKey === 'string' ? raw.publicKey.trim() : '';
  const userId = typeof raw.userId === 'string' ? raw.userId.trim() : '';
  if (!id || !publicKey || !userId) return null;

  const counterNum = Number(raw.counter);
  const createdAt =
    typeof raw.createdAt === 'string' && raw.createdAt.trim()
      ? raw.createdAt.trim()
      : new Date().toISOString();

  const clean: StoredPasskeyRecord = {
    id,
    publicKey,
    userId,
    counter: Number.isFinite(counterNum) && counterNum >= 0 ? Math.floor(counterNum) : 0,
    createdAt,
  };

  if (typeof raw.userName === 'string' && raw.userName.trim()) {
    clean.userName = raw.userName.trim();
  }
  if (typeof raw.userEmail === 'string' && raw.userEmail.trim()) {
    clean.userEmail = raw.userEmail.trim();
  }
  if (typeof raw.userPhone === 'string' && raw.userPhone.trim()) {
    clean.userPhone = raw.userPhone.trim();
  }
  if (typeof raw.deviceName === 'string' && raw.deviceName.trim()) {
    clean.deviceName = raw.deviceName.trim();
  }
  if (typeof raw.lastUsedAt === 'string' && raw.lastUsedAt.trim()) {
    clean.lastUsedAt = raw.lastUsedAt.trim();
  }
  if (typeof raw.updatedAt === 'string' && raw.updatedAt.trim()) {
    clean.updatedAt = raw.updatedAt.trim();
  }
  if (Array.isArray(raw.transports)) {
    const cleanTransports = raw.transports
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .map((t) => t.trim());
    if (cleanTransports.length > 0) {
      clean.transports = Array.from(new Set(cleanTransports));
    }
  }

  return clean;
}

/**
 * Merges passkey lists across multiple sources (Firestore, Supabase Auth metadata, local cache)
 * and linked account IDs without losing custom names or newer usage metadata.
 */
export function mergePasskeyRecords(...lists: Array<Array<Partial<StoredPasskeyRecord>> | null | undefined>): StoredPasskeyRecord[] {
  const byId = new Map<string, StoredPasskeyRecord>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const sanitized = sanitizePasskeyRecordForStorage(item);
      if (!sanitized) continue;
      const existing = byId.get(sanitized.id);
      if (!existing) {
        byId.set(sanitized.id, sanitized);
      } else {
        const existingUsed = existing.lastUsedAt ? Date.parse(existing.lastUsedAt) || 0 : 0;
        const nextUsed = sanitized.lastUsedAt ? Date.parse(sanitized.lastUsedAt) || 0 : 0;
        const existingUpdated = existing.updatedAt ? Date.parse(existing.updatedAt) || 0 : 0;
        const nextUpdated = sanitized.updatedAt ? Date.parse(sanitized.updatedAt) || 0 : 0;
        // If existing carries a strictly newer explicit updatedAt (e.g., from a recent rename),
        // preserve existing's deviceName so older cached records cannot revert custom names.
        const keepExistingName = existingUpdated > nextUpdated && Boolean(existing.deviceName);
        byId.set(sanitized.id, {
          ...existing,
          ...sanitized,
          counter: Math.max(existing.counter, sanitized.counter),
          deviceName: keepExistingName
            ? existing.deviceName
            : sanitized.deviceName || existing.deviceName,
          lastUsedAt: nextUsed >= existingUsed ? (sanitized.lastUsedAt || existing.lastUsedAt) : existing.lastUsedAt,
          updatedAt:
            existingUpdated > nextUpdated
              ? existing.updatedAt
              : sanitized.updatedAt || existing.updatedAt,
        });
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const tA = Date.parse(a.createdAt || '') || 0;
    const tB = Date.parse(b.createdAt || '') || 0;
    return tB - tA;
  });
}

/**
 * Normalizes SimpleWebAuthn v14 JSON options for strict Android Jetpack Credential Manager
 * (`androidx.credentials` + Google Play Services FIDO2) compatibility without altering Web behavior.
 */
export function normalizeAndroidCredentialOptions<T extends Record<string, any>>(
  options: T,
  mode: 'register' | 'login'
): T {
  if (!options || typeof options !== 'object') return options;
  const copy: Record<string, any> = { ...options };

  // Some GMS FIDO2 / Credential Manager versions reject empty `hints: []` with DataError
  if (Array.isArray(copy.hints) && copy.hints.length === 0) {
    delete copy.hints;
  }

  if (mode === 'register') {
    // Prioritize Android-universal algorithms ES256 (-7) and RS256 (-257)
    if (Array.isArray(copy.pubKeyCredParams)) {
      const preferredOrder = [-7, -257, -8];
      const validParams = copy.pubKeyCredParams.filter(
        (p: any) => p && typeof p.alg === 'number' && p.type === 'public-key'
      );
      if (validParams.length > 0) {
        copy.pubKeyCredParams = [...validParams].sort((a: any, b: any) => {
          const iA = preferredOrder.indexOf(a.alg);
          const iB = preferredOrder.indexOf(b.alg);
          return (iA === -1 ? 99 : iA) - (iB === -1 ? 99 : iB);
        });
      }
    }

    if (Array.isArray(copy.excludeCredentials)) {
      copy.excludeCredentials = copy.excludeCredentials
        .filter((c: any) => c && typeof c.id === 'string' && c.id.trim().length > 0)
        .map((c: any) => {
          const entry: Record<string, any> = {
            id: c.id.trim(),
            type: 'public-key',
          };
          if (Array.isArray(c.transports) && c.transports.length > 0) {
            entry.transports = c.transports.filter((t: unknown) => typeof t === 'string' && t.trim().length > 0);
          }
          return entry;
        });
    }
  } else {
    if (Array.isArray(copy.allowCredentials)) {
      const cleanedAllow = copy.allowCredentials
        .filter((c: any) => c && typeof c.id === 'string' && c.id.trim().length > 0)
        .map((c: any) => {
          const entry: Record<string, any> = {
            id: c.id.trim(),
            type: 'public-key',
          };
          if (Array.isArray(c.transports) && c.transports.length > 0) {
            entry.transports = c.transports.filter((t: unknown) => typeof t === 'string' && t.trim().length > 0);
          }
          return entry;
        });
      if (cleanedAllow.length > 0) {
        copy.allowCredentials = cleanedAllow;
      } else {
        delete copy.allowCredentials;
      }
    }
  }

  return copy as T;
}

/**
 * Extracts the linked user ID from a Firestore `users_by_phone` or `users_by_email` index document.
 * `syncUserToFirebase` stores `user_id` (snake_case), while legacy/alternate writers may store `uid` or `userId`.
 */
export function extractLinkedUserIdFromIndexDoc(
  data: Record<string, unknown> | null | undefined
): string {
  if (!data || typeof data !== 'object') return '';
  for (const candidate of [data.user_id, data.uid, data.userId]) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return '';
}

/**
 * Builds the canonical Firestore `users_by_email` document ID matching `syncUserToFirebase`.
 */
export function buildFirestoreEmailIndexKey(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return '';
  return clean.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

/**
 * Returns deduplicated Firestore `users_by_email` lookup keys (canonical + legacy alphanumeric-only)
 * so historic email index documents containing hyphens or underscores are always found.
 */
export function getEmailIndexLookupKeys(email: string): string[] {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return [];
  const canonical = buildFirestoreEmailIndexKey(clean);
  const legacy = clean.replace(/[^a-z0-9]/g, '_').slice(0, 120);
  const keys: string[] = [];
  if (canonical) keys.push(canonical);
  if (legacy && legacy !== canonical) keys.push(legacy);
  return keys;
}

/**
 * Safely extracts and sanitizes saved passkeys directly from a verified Supabase Auth user's
 * `user_metadata.passkeys` so passkeys remain visible even when `SUPABASE_SERVICE_ROLE_KEY` is unavailable.
 */
export function extractUserMetadataPasskeys(
  authUser: Record<string, any> | null | undefined
): StoredPasskeyRecord[] {
  const rawList = authUser?.user_metadata?.passkeys;
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  return mergePasskeyRecords(rawList);
}

/**
 * Determines whether a client passkey API request should retry once using its fallback auth token
 * (e.g., retrying with the server session token if a cached Supabase token returns 401 or 403).
 */
export function shouldRetryPasskeyWithFallbackToken(
  status: number,
  hasFallbackToken: boolean
): boolean {
  return Boolean(hasFallbackToken) && (status === 401 || status === 403);
}

function extractLast10PhoneDigits(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length >= 10) {
    const last10 = digits.slice(-10);
    if (/^[6-9]\d{9}$/.test(last10)) return last10;
  }
  return '';
}

/**
 * Filters passkey records belonging to an authenticated user across all their verified
 * linked userIds, verified emails, and verified 10-digit phone numbers.
 */
export function filterPasskeysForOwner(
  records: Array<Partial<StoredPasskeyRecord>> | null | undefined,
  owner: {
    allowedUserIds: string[];
    verifiedEmails?: string[];
    verifiedPhones?: string[];
  }
): StoredPasskeyRecord[] {
  if (!Array.isArray(records) || records.length === 0) return [];
  const allowedIdSet = new Set(owner.allowedUserIds.map((id) => String(id || '').trim()).filter(Boolean));
  const allowedEmailSet = new Set(
    (owner.verifiedEmails || [])
      .map((e) => String(e || '').trim().toLowerCase())
      .filter((e) => e.includes('@') && !e.includes('@girirajpower.internal'))
  );
  const allowedPhoneSet = new Set(
    (owner.verifiedPhones || []).map((p) => extractLast10PhoneDigits(p)).filter(Boolean)
  );

  const matched: StoredPasskeyRecord[] = [];
  for (const raw of records) {
    const clean = sanitizePasskeyRecordForStorage(raw);
    if (!clean) continue;
    const idMatches = allowedIdSet.has(clean.userId);
    const emailMatches =
      Boolean(clean.userEmail) && allowedEmailSet.has(clean.userEmail!.trim().toLowerCase());
    const phone10 = extractLast10PhoneDigits(clean.userPhone);
    const phoneMatches = Boolean(phone10) && allowedPhoneSet.has(phone10);
    if (idMatches || emailMatches || phoneMatches) {
      matched.push(clean);
    }
  }
  return mergePasskeyRecords(matched);
}

/**
 * Merges passkey sources with strict authoritative precedence:
 * - Authoritative cloud stores (Supabase `user_passkeys` table, Firestore `users/{uid}`,
 *   Supabase Admin `user_metadata`) take highest precedence over ephemeral local disk cache.
 * - Stale JWT `user_metadata.passkeys` (`jwtMetaCreds`) is ONLY used as a fallback when no
 *   authoritative cloud store was reachable, preventing deleted passkeys from resurrecting
 *   and preventing stale JWT metadata from overwriting freshly renamed passkey names.
 */
export function mergeAuthoritativePasskeySources(sources: {
  tableCreds?: StoredPasskeyRecord[] | null;
  firestoreCreds?: StoredPasskeyRecord[] | null;
  adminMetaCreds?: StoredPasskeyRecord[] | null;
  jwtMetaCreds?: StoredPasskeyRecord[] | null;
  localCreds?: StoredPasskeyRecord[] | null;
}): StoredPasskeyRecord[] {
  const hasAuthoritativeCloud =
    sources.tableCreds !== null && sources.tableCreds !== undefined
      ? true
      : sources.firestoreCreds !== null && sources.firestoreCreds !== undefined
        ? true
        : sources.adminMetaCreds !== null && sources.adminMetaCreds !== undefined;

  if (hasAuthoritativeCloud) {
    // Authoritative cloud stores (Supabase table, Firestore users/{uid}.passkeys, Supabase Admin metadata)
    // are the single source of truth across containers and devices. Returning cloudCombined directly
    // guarantees deleted passkeys never resurrect from stale container disk or stale JWT claims,
    // and renamed passkeys never revert.
    return mergePasskeyRecords(
      sources.adminMetaCreds || [],
      sources.firestoreCreds || [],
      sources.tableCreds || []
    );
  }

  // No authoritative cloud store has a record yet (or cloud unavailable) -> fall back to JWT + local cache
  return mergePasskeyRecords(sources.jwtMetaCreds || [], sources.localCreds || []);
}

/**
 * Builds the deduplicated list of cloud owner IDs (Firestore `users/{uid}` and Supabase Auth UUIDs)
 * that should be synced when renaming or deleting a passkey, including the credential's original `userId`
 * when matched via linked verified email or phone.
 */
export function resolvePasskeyPersistTargetIds(params: {
  allowedUserIds?: string[] | null;
  supabaseAuthUserId?: string | null;
  credentialUserId?: string | null;
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string | null) => {
    const clean = String(raw || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  for (const id of params.allowedUserIds || []) {
    add(id);
  }
  add(params.supabaseAuthUserId);
  add(params.credentialUserId);
  return out;
}

function toBase64UrlNoPad(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Normalizes WebAuthn / Android Jetpack Credential Manager registration and authentication
 * JSON payloads so `@simplewebauthn/server` strict checks (`id === rawId`, unpadded base64url,
 * `type === 'public-key'`, non-null `userHandle`) always succeed across Android OEMs & GMS versions.
 */
export function normalizePasskeyCredentialResponse<T extends Record<string, any>>(raw: T): T {
  if (!raw || typeof raw !== 'object') return raw;

  const copy: Record<string, any> = { ...raw };
  const normalizedId = toBase64UrlNoPad(copy.id || copy.rawId);
  if (normalizedId) {
    copy.id = normalizedId;
    copy.rawId = normalizedId;
  } else if (typeof copy.rawId === 'string' && copy.rawId.trim()) {
    const normalizedRawId = toBase64UrlNoPad(copy.rawId);
    copy.id = normalizedRawId;
    copy.rawId = normalizedRawId;
  }

  if (!copy.type || typeof copy.type !== 'string') {
    copy.type = 'public-key';
  }
  if (!copy.clientExtensionResults || typeof copy.clientExtensionResults !== 'object') {
    copy.clientExtensionResults = {};
  }

  if (copy.response && typeof copy.response === 'object') {
    const resp: Record<string, any> = { ...copy.response };
    for (const field of ['clientDataJSON', 'authenticatorData', 'signature', 'attestationObject']) {
      if (typeof resp[field] === 'string' && resp[field].trim()) {
        resp[field] = toBase64UrlNoPad(resp[field]);
      }
    }
    if (resp.userHandle === null || resp.userHandle === '') {
      delete resp.userHandle;
    } else if (typeof resp.userHandle === 'string') {
      const normalizedHandle = toBase64UrlNoPad(resp.userHandle);
      if (normalizedHandle) {
        resp.userHandle = normalizedHandle;
      } else {
        delete resp.userHandle;
      }
    }
    copy.response = resp;
  }

  return copy as T;
}





