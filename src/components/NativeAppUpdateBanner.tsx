import React, { useEffect, useState, useCallback } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import {
  DEFAULT_NATIVE_APP_UPDATE_STATE,
  NativeAppUpdateState,
  completeNativeFlexibleUpdate,
  isNativeAppUpdateBridgeAvailable,
  parseNativeAppUpdateState,
  shouldShowNativeUpdateBanner,
} from '../utils/nativeAppUpdateHelper';

/**
 * Native Google Play Flexible In-App Update Banner (Zomato-style)
 *
 * - Renders `null` on web browsers and whenever no Play Store update is actively downloading/ready.
 * - When Android's Play Core Flexible update downloads in the background, shows a sleek floating
 *   progress bar above the bottom navigation.
 * - Once downloaded (`DOWNLOADED`), shows a one-tap "Restart" action that triggers
 *   `appUpdateManager.completeUpdate()` to install seamlessly in-place.
 */
export const NativeAppUpdateBanner: React.FC = () => {
  const [updateState, setUpdateState] = useState<NativeAppUpdateState>(DEFAULT_NATIVE_APP_UPDATE_STATE);
  const [dismissedDownloadVersion, setDismissedDownloadVersion] = useState<number | null>(null);
  const [dismissedReadyVersion, setDismissedReadyVersion] = useState<number | null>(null);
  const [isApplying, setIsApplying] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Pick up any update state that completed before React finished mounting
    if (isNativeAppUpdateBridgeAvailable() && typeof window.SmartRunAppUpdate?.getLatestState === 'function') {
      try {
        const initialJson = window.SmartRunAppUpdate.getLatestState();
        if (initialJson) {
          setUpdateState(parseNativeAppUpdateState(initialJson));
        }
      } catch {
        // Ignore bridge read failures cleanly
      }
    }

    const handleNativeUpdateEvent = (event: Event) => {
      const customEvent = event as CustomEvent;
      const next = parseNativeAppUpdateState(customEvent?.detail);
      setUpdateState(next);
      if (next.status === 'DOWNLOADED') {
        // Always surface when background download finishes, even if user minimized the progress bar
        setDismissedDownloadVersion(null);
        setIsApplying(false);
      } else if (next.status === 'FAILED' || next.status === 'CANCELED' || next.status === 'INSTALLED') {
        setIsApplying(false);
      }
    };

    window.addEventListener('smartrun:app-update', handleNativeUpdateEvent);
    return () => {
      window.removeEventListener('smartrun:app-update', handleNativeUpdateEvent);
    };
  }, []);

  const handleRestartToInstall = useCallback(() => {
    if (isApplying) return;
    setIsApplying(true);
    const triggered = completeNativeFlexibleUpdate();
    if (!triggered) {
      // Fallback reset if invoked outside native bridge (e.g. preview tests)
      setTimeout(() => setIsApplying(false), 1200);
    }
  }, [isApplying]);

  const handleDismiss = useCallback(() => {
    const verKey = updateState.availableVersionCode ?? -1;
    if (updateState.status === 'DOWNLOADING') {
      setDismissedDownloadVersion(verKey);
    } else if (updateState.status === 'DOWNLOADED') {
      setDismissedReadyVersion(verKey);
    }
  }, [updateState.availableVersionCode, updateState.status]);

  const activeDismissed =
    updateState.status === 'DOWNLOADING'
      ? dismissedDownloadVersion
      : updateState.status === 'DOWNLOADED'
        ? dismissedReadyVersion
        : null;

  if (!shouldShowNativeUpdateBanner(updateState, activeDismissed)) {
    return null;
  }

  const isDownloaded = updateState.status === 'DOWNLOADED';
  const isInstalling = updateState.status === 'INSTALLING' || isApplying;
  const pct = updateState.progressPercent;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="native-app-update-banner"
      className="fixed left-3 right-3 sm:left-auto sm:right-5 sm:w-[360px] z-[95] bottom-[calc(4.75rem+var(--safe-area-bottom,0px))] sm:bottom-6 pointer-events-auto"
    >
      <div className="bg-[#111827] text-white rounded-2xl shadow-[0_12px_32px_rgba(0,0,0,0.28)] border border-white/10 px-3.5 py-3 overflow-hidden">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
            {isInstalling ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : isDownloaded ? (
              <RefreshCw className="w-4 h-4" />
            ) : (
              <Download className="w-4 h-4 animate-pulse" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-bold leading-tight text-white truncate">
              {isInstalling
                ? 'Installing update...'
                : isDownloaded
                  ? 'Update ready'
                  : 'Updating SmartRun...'}
            </p>
            <p className="text-[11px] text-slate-300 mt-0.5 leading-snug truncate">
              {isInstalling
                ? 'Restarting SmartRun now'
                : isDownloaded
                  ? 'Restart to install update'
                  : pct !== null
                    ? `${pct}% downloaded`
                    : 'Downloading in background'}
            </p>
          </div>

          {isDownloaded && !isInstalling && (
            <button
              type="button"
              onClick={handleRestartToInstall}
              className="shrink-0 bg-amber-400 hover:bg-amber-300 active:scale-95 text-slate-950 font-extrabold text-xs px-3.5 py-2 rounded-xl transition-all cursor-pointer whitespace-nowrap"
            >
              Restart
            </button>
          )}

          {!isInstalling && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss update notification"
              className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {updateState.status === 'DOWNLOADING' && (
          <div className="mt-2.5 h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-amber-400 rounded-full transition-all duration-300"
              style={{ width: `${pct !== null ? Math.max(pct, 6) : 35}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
