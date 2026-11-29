/**
 * Pure helper utilities for Google Play Native Flexible In-App Updates
 * bridged from MainActivity (`window.SmartRunAppUpdate` & `smartrun:app-update` events).
 */

export type NativeAppUpdateStatus =
  | 'IDLE'
  | 'CHECKING'
  | 'AVAILABLE'
  | 'DOWNLOADING'
  | 'DOWNLOADED'
  | 'INSTALLING'
  | 'INSTALLED'
  | 'CANCELED'
  | 'FAILED'
  | 'UNAVAILABLE';

export interface NativeAppUpdateState {
  status: NativeAppUpdateStatus;
  bytesDownloaded: number;
  totalBytesToDownload: number;
  availableVersionCode: number | null;
  progressPercent: number | null;
}

export interface SmartRunAppUpdateBridge {
  isSupported?: () => boolean;
  checkForUpdate?: (forcePrompt?: boolean) => void;
  completeUpdate?: () => void;
  getLatestState?: () => string;
}

declare global {
  interface Window {
    SmartRunAppUpdate?: SmartRunAppUpdateBridge;
  }
}

const VALID_STATUSES = new Set<NativeAppUpdateStatus>([
  'IDLE',
  'CHECKING',
  'AVAILABLE',
  'DOWNLOADING',
  'DOWNLOADED',
  'INSTALLING',
  'INSTALLED',
  'CANCELED',
  'FAILED',
  'UNAVAILABLE',
]);

export const DEFAULT_NATIVE_APP_UPDATE_STATE: NativeAppUpdateState = {
  status: 'IDLE',
  bytesDownloaded: 0,
  totalBytesToDownload: 0,
  availableVersionCode: null,
  progressPercent: null,
};

/**
 * Computes a clamped integer download percentage (0..100) or null if total bytes are unknown.
 */
export function computeDownloadProgressPercent(
  bytesDownloaded: unknown,
  totalBytesToDownload: unknown
): number | null {
  const downloaded = Number(bytesDownloaded);
  const total = Number(totalBytesToDownload);
  if (!Number.isFinite(downloaded) || !Number.isFinite(total) || total <= 0 || downloaded < 0) {
    return null;
  }
  const rawPct = Math.round((downloaded / total) * 100);
  return Math.max(0, Math.min(100, rawPct));
}

/**
 * Safely parses a native Android `smartrun:app-update` event payload (object or JSON string)
 * into a normalized `NativeAppUpdateState`. Never throws on malformed input.
 */
export function parseNativeAppUpdateState(raw: unknown): NativeAppUpdateState {
  if (!raw) {
    return { ...DEFAULT_NATIVE_APP_UPDATE_STATE };
  }

  let parsed: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { ...DEFAULT_NATIVE_APP_UPDATE_STATE };
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object') {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      return { ...DEFAULT_NATIVE_APP_UPDATE_STATE };
    }
  } else if (typeof raw === 'object') {
    parsed = raw as Record<string, unknown>;
  }

  if (!parsed) {
    return { ...DEFAULT_NATIVE_APP_UPDATE_STATE };
  }

  const rawStatus = typeof parsed.status === 'string' ? parsed.status.trim().toUpperCase() : 'IDLE';
  const status: NativeAppUpdateStatus = VALID_STATUSES.has(rawStatus as NativeAppUpdateStatus)
    ? (rawStatus as NativeAppUpdateStatus)
    : 'IDLE';

  const rawDownloaded = Number(parsed.bytesDownloaded);
  const rawTotal = Number(parsed.totalBytesToDownload);
  const bytesDownloaded = Number.isFinite(rawDownloaded) && rawDownloaded > 0 ? Math.floor(rawDownloaded) : 0;
  const totalBytesToDownload = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.floor(rawTotal) : 0;

  const rawVersion = Number(parsed.availableVersionCode);
  const availableVersionCode =
    Number.isFinite(rawVersion) && rawVersion > 0 ? Math.floor(rawVersion) : null;

  const progressPercent =
    status === 'DOWNLOADED' || status === 'INSTALLING' || status === 'INSTALLED'
      ? 100
      : computeDownloadProgressPercent(bytesDownloaded, totalBytesToDownload);

  return {
    status,
    bytesDownloaded,
    totalBytesToDownload,
    availableVersionCode,
    progressPercent,
  };
}

/**
 * Determines whether the non-blocking in-app flexible update banner should be visible.
 * - Shows during active background download (`DOWNLOADING`) unless dismissed for that version.
 * - Always shows when ready to install (`DOWNLOADED`) unless dismissed for that version.
 * - Shows briefly while applying (`INSTALLING`).
 * - Hidden in all idle/terminal states (`IDLE`, `INSTALLED`, `CANCELED`, `FAILED`, `UNAVAILABLE`).
 */
export function shouldShowNativeUpdateBanner(
  state: NativeAppUpdateState | null | undefined,
  dismissedForVersion: number | null = null
): boolean {
  if (!state) return false;
  if (state.status === 'INSTALLING') return true;
  if (state.status !== 'DOWNLOADING' && state.status !== 'DOWNLOADED') {
    return false;
  }
  if (
    dismissedForVersion !== null &&
    state.availableVersionCode !== null &&
    dismissedForVersion === state.availableVersionCode &&
    state.status === 'DOWNLOADING'
  ) {
    // Allow dismissing the download progress pill, but still surface when DOWNLOADED finishes
    return false;
  }
  if (
    dismissedForVersion !== null &&
    dismissedForVersion === (state.availableVersionCode ?? -1) &&
    state.status === 'DOWNLOADED'
  ) {
    return false;
  }
  return true;
}

/**
 * Checks whether MainActivity's `window.SmartRunAppUpdate` bridge is injected and ready.
 */
export function isNativeAppUpdateBridgeAvailable(
  win: { SmartRunAppUpdate?: SmartRunAppUpdateBridge } | undefined = typeof window !== 'undefined' ? window : undefined
): boolean {
  const bridge = win?.SmartRunAppUpdate;
  if (!bridge || typeof bridge.completeUpdate !== 'function') {
    return false;
  }
  try {
    return typeof bridge.isSupported === 'function' ? Boolean(bridge.isSupported()) : true;
  } catch {
    return false;
  }
}

/**
 * Triggers a manual Google Play Flexible update check from Settings/Profile if needed.
 */
export function triggerNativeAppUpdateCheck(forcePrompt = true): boolean {
  if (!isNativeAppUpdateBridgeAvailable()) return false;
  try {
    window.SmartRunAppUpdate?.checkForUpdate?.(forcePrompt);
    return true;
  } catch {
    return false;
  }
}

/**
 * Completes a downloaded Google Play Flexible update (restarts the app seamlessly to apply it).
 */
export function completeNativeFlexibleUpdate(): boolean {
  if (!isNativeAppUpdateBridgeAvailable()) return false;
  try {
    window.SmartRunAppUpdate?.completeUpdate?.();
    return true;
  } catch {
    return false;
  }
}
