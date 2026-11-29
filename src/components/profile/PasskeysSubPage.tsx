import React, { useState, useEffect, useRef } from 'react';
import { Fingerprint, KeyRound, Plus, Trash2, CheckCircle2, AlertCircle, Loader2, Laptop, Smartphone, Pencil, Check, X } from 'lucide-react';
import { UserProfile } from '../../types';
import { apiUrl } from '../../lib/apiBase';
import { supabase } from '../../lib/supabaseClient';
import { ProfileSubPageNavbar } from './ProfileSubPageNavbar';
import {
  createPasskeyCredential,
  getPasskeyPlatformTag,
  isPasskeySupported
} from '../../services/passkeyService';
import {
  extractUserMetadataPasskeys,
  formatPasskeyError,
  MAX_PASSKEY_NAME_LENGTH,
  sanitizePasskeyDeviceName,
  shouldRetryPasskeyWithFallbackToken
} from '../../utils/passkeyHelper';
import { isNativePhoneApp } from '../../utils/platformDetection';
import { getServerAuthToken } from '../../services/serverAuthService';

interface PasskeyItem {
  id: string;
  deviceName?: string;
  createdAt: string;
  lastUsedAt?: string;
}

interface PasskeysSubPageProps {
  userProfile: UserProfile | null;
  onBack: () => void;
}

export const PasskeysSubPage: React.FC<PasskeysSubPageProps> = ({ userProfile, onBack }) => {
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRegistering, setIsRegistering] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isSupported, setIsSupported] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [isSavingRename, setIsSavingRename] = useState(false);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const userId = userProfile?.id || '';
  const isNativeApp = isNativePhoneApp();

  // Check WebAuthn / Native Android Credential Manager support
  useEffect(() => {
    const syncSupport = () => {
      try {
        setIsSupported(isPasskeySupported());
      } catch {
        setIsSupported(false);
      }
    };
    syncSupport();
    window.addEventListener('focus', syncSupport);
    return () => window.removeEventListener('focus', syncSupport);
  }, []);

  const resolveFreshAuthTokens = async (): Promise<{ primary: string | null; fallback: string | null }> => {
    let supabaseToken: string | null = null;
    try {
      const { data } = await supabase.auth.getSession();
      const session = data?.session;
      if (session?.access_token) {
        const expiresAtMs = (session.expires_at || 0) * 1000;
        const isExpiredOrSoon = expiresAtMs > 0 && expiresAtMs - Date.now() < 30_000;
        if (isExpiredOrSoon) {
          const refreshed = await supabase.auth.refreshSession().catch(() => ({ data: { session: null } }));
          supabaseToken = refreshed?.data?.session?.access_token || session.access_token;
        } else {
          supabaseToken = session.access_token;
        }
      }
    } catch {}
    const serverToken = getServerAuthToken();
    if (supabaseToken && serverToken && supabaseToken !== serverToken) {
      return { primary: supabaseToken, fallback: serverToken };
    }
    return { primary: supabaseToken || serverToken || null, fallback: null };
  };

  const sendPasskeyRequestWithToken = async (
    path: string,
    token: string | null,
    init: { method?: string; body?: Record<string, any>; timeoutMs?: number } = {}
  ): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), init.timeoutMs ?? 15000)
      : null;
    try {
      return await fetch(apiUrl(path), {
        method: init.method || 'GET',
        credentials: isNativeApp ? 'omit' : 'include',
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: controller?.signal
      });
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }
  };

  // Sends passkey API requests without custom CORS preflight headers (platform goes in JSON body)
  // and automatically retries once with the server session token if a cached Supabase JWT returns 401/403.
  const fetchPasskeyApi = async (
    path: string,
    init: { method?: string; body?: Record<string, any> } = {}
  ): Promise<Response> => {
    const { primary, fallback } = await resolveFreshAuthTokens();
    const firstRes = await sendPasskeyRequestWithToken(path, primary, init);
    if (shouldRetryPasskeyWithFallbackToken(firstRes.status, Boolean(fallback))) {
      return await sendPasskeyRequestWithToken(path, fallback, init);
    }
    return firstRes;
  };

  // Fetch registered passkeys for this user (authoritative server list across all linked account IDs)
  const loadPasskeys = async (opts?: { preserveOnFailure?: boolean; silentErrors?: boolean }) => {
    setIsLoading(true);
    try {
      let combined: PasskeyItem[] = [];
      let serverLoadSucceeded = false;
      let serverLoadError: string | null = null;

      // 1. Fetch from server passkey store (merges all linked IDs for the signed-in user)
      try {
        const { primary, fallback } = await resolveFreshAuthTokens();
        const initialPath = userId
          ? `/api/auth/passkey/list?userId=${encodeURIComponent(userId)}`
          : '/api/auth/passkey/list';
        let res = await sendPasskeyRequestWithToken(initialPath, primary);
        if (shouldRetryPasskeyWithFallbackToken(res.status, Boolean(fallback))) {
          res = await sendPasskeyRequestWithToken(initialPath, fallback);
        }
        // If local userProfile.id differs from the active token's primary ID (e.g. linked phone/Google account),
        // retry without ?userId= so the server authoritatively returns the authenticated session's passkeys.
        if (res.status === 403 && userId) {
          res = await sendPasskeyRequestWithToken('/api/auth/passkey/list', primary);
          if (shouldRetryPasskeyWithFallbackToken(res.status, Boolean(fallback))) {
            res = await sendPasskeyRequestWithToken('/api/auth/passkey/list', fallback);
          }
        }

        const data = await res.json().catch(() => null);
        if (res.ok && data && data.success && Array.isArray(data.credentials)) {
          serverLoadSucceeded = true;
          combined = [...data.credentials];

          // If primary token returned 0 passkeys and a distinct fallback session token exists
          // (e.g. Supabase token vs server session token), check fallback once so linked passkeys never hide.
          if (combined.length === 0 && fallback) {
            try {
              const fbRes = await sendPasskeyRequestWithToken('/api/auth/passkey/list', fallback);
              const fbData = await fbRes.json().catch(() => null);
              if (fbRes.ok && fbData?.success && Array.isArray(fbData.credentials) && fbData.credentials.length > 0) {
                combined = [...fbData.credentials];
              }
            } catch {}
          }
        } else if (!res.ok) {
          serverLoadError =
            res.status === 401
              ? 'Your sign-in session expired. Please sign in again to view your saved passkeys.'
              : data?.error || `Could not load saved passkeys (HTTP ${res.status}).`;
        }
      } catch (err: any) {
        console.debug('[Server Passkeys] Load error:', err);
        serverLoadError = formatPasskeyError(err, { isNativeApp, mode: 'login' }).message;
      }

      // 2. Only fall back to cached Supabase JWT user_metadata.passkeys when the server list failed,
      // so stale JWT claims can never resurrect deleted passkeys or revert freshly renamed passkeys.
      if (!serverLoadSucceeded) {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          const metaPasskeys = extractUserMetadataPasskeys(sessionData?.session?.user);
          if (metaPasskeys.length > 0) {
            const existingIds = new Set(combined.map((c) => c.id));
            metaPasskeys.forEach((pk) => {
              if (!existingIds.has(pk.id)) {
                existingIds.add(pk.id);
                combined.push({
                  id: pk.id,
                  deviceName: pk.deviceName || 'Saved Passkey',
                  createdAt: pk.createdAt,
                  lastUsedAt: pk.lastUsedAt
                });
              }
            });
          }
        } catch {}
      }

      try {
        if ((supabase.auth as any)?.passkey?.list) {
          const { data: sbPasskeys } = await (supabase.auth as any).passkey.list();
          if (sbPasskeys && Array.isArray(sbPasskeys)) {
            const existingIds = new Set(combined.map((c) => c.id));
            sbPasskeys.forEach((pk: any) => {
              if (!existingIds.has(pk.id)) {
                existingIds.add(pk.id);
                combined.push({
                  id: pk.id,
                  deviceName: pk.friendly_name || pk.nickname || 'Supabase Passkey',
                  createdAt: pk.created_at || new Date().toISOString(),
                  lastUsedAt: pk.last_used_at
                });
              }
            });
          }
        }
      } catch (sbErr) {
        console.debug('[Supabase Passkeys] List notice:', sbErr);
      }

      if (combined.length > 0 || !opts?.preserveOnFailure || !serverLoadError) {
        setPasskeys((prev) => {
          if (opts?.preserveOnFailure && combined.length === 0 && prev.length > 0) {
            return prev;
          }
          return combined;
        });
      }

      if (serverLoadError && combined.length === 0 && !opts?.silentErrors) {
        setMessage({ type: 'error', text: serverLoadError });
      }
    } catch (e) {
      console.debug('[Passkeys] Load error:', e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadPasskeys();
  }, [userId]);

  // Create a new passkey on this device (WebAuthn Browser or Native Android Credential Manager)
  const handleCreatePasskey = async () => {
    if (!userId) {
      setMessage({ type: 'error', text: 'You must be signed in to set up a passkey.' });
      return;
    }
    setMessage(null);
    setIsRegistering(true);
    const platformTag = getPasskeyPlatformTag();
    const startTs = Date.now();

    try {
      // 1. Get registration options from server (retry without userId if linked profile alias returns 403)
      const optBodyBase = {
        email: userProfile?.email || undefined,
        phone: userProfile?.phone || undefined,
        fullName: userProfile?.name || 'Customer',
        platform: platformTag
      };
      let optRes = await fetchPasskeyApi('/api/auth/passkey/register-options', {
        method: 'POST',
        body: userId ? { userId, ...optBodyBase } : optBodyBase
      });
      let usedExplicitUserId = Boolean(userId);
      if (optRes.status === 403 && userId) {
        usedExplicitUserId = false;
        optRes = await fetchPasskeyApi('/api/auth/passkey/register-options', {
          method: 'POST',
          body: optBodyBase
        });
      }

      const optData = await optRes.json().catch(() => null);
      if (!optRes.ok || !optData || !optData.success || !optData.options) {
        throw new Error(optData?.error || 'Failed to start passkey setup.');
      }

      // 2. Trigger native device biometric prompt (Android Credential Manager, Touch ID, Windows Hello, Face ID)
      const promptStartTs = Date.now();
      let regResp;
      try {
        regResp = await createPasskeyCredential(optData.options);
      } catch (promptErr: any) {
        const formatted = formatPasskeyError(promptErr, {
          isNativeApp,
          mode: 'register',
          elapsedMs: Date.now() - promptStartTs
        });
        if (formatted.message) {
          setMessage({ type: 'error', text: formatted.message });
        }
        return;
      }

      // 3. Determine device label
      let deviceLabel = 'This Device';
      if (platformTag === 'android_native') {
        deviceLabel = 'Android App (Biometric Passkey)';
      } else if (typeof navigator !== 'undefined') {
        const ua = navigator.userAgent;
        if (/Android/i.test(ua)) deviceLabel = 'Android Phone / Tablet';
        else if (/iPhone|iPad/i.test(ua)) deviceLabel = 'Apple Device (Face ID / Touch ID)';
        else if (/Macintosh|Mac OS/i.test(ua)) deviceLabel = 'MacBook (Touch ID)';
        else if (/Windows/i.test(ua)) deviceLabel = 'Windows PC (Windows Hello)';
        else deviceLabel = 'Browser Passkey';
      }

      // 4. Verify on server
      const verifyRes = await fetchPasskeyApi('/api/auth/passkey/register-verify', {
        method: 'POST',
        body: {
          ...(usedExplicitUserId && userId ? { userId } : {}),
          response: regResp,
          challengeToken: optData.challengeToken,
          deviceName: deviceLabel,
          email: userProfile?.email || undefined,
          phone: userProfile?.phone || undefined,
          fullName: userProfile?.name || 'Customer',
          platform: platformTag
        }
      });

      const verifyData = await verifyRes.json().catch(() => null);
      if (!verifyRes.ok || !verifyData || !verifyData.success) {
        throw new Error(verifyData?.error || 'Failed to save passkey on server.');
      }

      // Optimistically display the saved device immediately even before reloading the full list
      const savedCred: PasskeyItem | null =
        verifyData.credential?.id
          ? verifyData.credential
          : verifyData.credentialId
            ? {
                id: verifyData.credentialId,
                deviceName: deviceLabel,
                createdAt: new Date().toISOString(),
                lastUsedAt: new Date().toISOString()
              }
            : null;
      if (savedCred) {
        setPasskeys((prev) => [savedCred, ...prev.filter((item) => item.id !== savedCred.id)]);
      }

      setMessage({
        type: 'success',
        text: isNativeApp
          ? 'Passkey saved! Next time you sign in on SmartRun, tap Passkey to unlock instantly with your fingerprint or screen lock.'
          : 'Passkey saved! Next time you sign in, tap Passkey or select it from your browser autofill bar.'
      });
      supabase.auth.refreshSession().catch(() => {});
      await loadPasskeys({ preserveOnFailure: true, silentErrors: true });
    } catch (err: any) {
      const formatted = formatPasskeyError(err, {
        isNativeApp,
        mode: 'register',
        elapsedMs: Date.now() - startTs
      });
      if (formatted.message) {
        setMessage({ type: 'error', text: formatted.message });
      }
    } finally {
      setIsRegistering(false);
    }
  };

  // Delete a passkey (inline two-tap confirmation — avoids blocked window.confirm in WebView/iframes)
  const handleDeletePasskey = async (id: string) => {
    if (confirmDeleteId !== id) {
      cancelRenamePasskey();
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    try {
      try {
        if ((supabase.auth as any)?.passkey?.delete) {
          await (supabase.auth as any).passkey.delete({ id });
        }
      } catch (sbErr) {
        console.debug('[Supabase Passkey Delete notice]:', sbErr);
      }

      const deletePath = userId
        ? `/api/auth/passkey/${encodeURIComponent(id)}?userId=${encodeURIComponent(userId)}`
        : `/api/auth/passkey/${encodeURIComponent(id)}`;
      let res = await fetchPasskeyApi(deletePath, { method: 'DELETE' });
      if (res.status === 403 && userId) {
        res = await fetchPasskeyApi(`/api/auth/passkey/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        setPasskeys((prev) => prev.filter((p) => p.id !== id));
        setMessage({ type: 'success', text: 'Passkey removed.' });
        supabase.auth.refreshSession().catch(() => {});
      } else {
        setMessage({ type: 'error', text: data?.error || 'Failed to delete passkey.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Failed to delete passkey.' });
    }
  };

  // Start inline renaming of a saved passkey
  const startRenamePasskey = (pk: PasskeyItem) => {
    if (isSavingRename) return;
    setConfirmDeleteId(null);
    setMessage(null);
    setRenameError(null);
    setEditingId(pk.id);
    setEditingName(pk.deviceName || 'Saved Passkey');
    window.requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  };

  const cancelRenamePasskey = () => {
    setEditingId(null);
    setEditingName('');
    setRenameError(null);
  };

  // Save custom name for a saved passkey
  const handleSaveRename = async (pk: PasskeyItem) => {
    if (isSavingRename) return;
    const validated = sanitizePasskeyDeviceName(editingName);
    if (!validated.valid) {
      setRenameError(validated.error || 'Please enter a valid passkey name.');
      renameInputRef.current?.focus();
      return;
    }

    if (validated.name === (pk.deviceName || '').trim()) {
      cancelRenamePasskey();
      return;
    }

    setIsSavingRename(true);
    setRenameError(null);
    setMessage(null);
    try {
      const renamePath = userId
        ? `/api/auth/passkey/${encodeURIComponent(pk.id)}?userId=${encodeURIComponent(userId)}`
        : `/api/auth/passkey/${encodeURIComponent(pk.id)}`;
      let res = await fetchPasskeyApi(renamePath, {
        method: 'PATCH',
        body: {
          ...(userId ? { userId } : {}),
          deviceName: validated.name
        }
      });
      if (res.status === 403 && userId) {
        res = await fetchPasskeyApi(`/api/auth/passkey/${encodeURIComponent(pk.id)}`, {
          method: 'PATCH',
          body: {
            deviceName: validated.name
          }
        });
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to rename passkey.');
      }

      const savedName = data?.credential?.deviceName || validated.name;
      setPasskeys((prev) =>
        prev.map((item) => (item.id === pk.id ? { ...item, deviceName: savedName } : item))
      );
      setMessage({ type: 'success', text: 'Passkey name updated.' });
      cancelRenamePasskey();
      supabase.auth.refreshSession().catch(() => {});
    } catch (err: any) {
      const errText =
        err?.name === 'AbortError'
          ? 'Request timed out while saving. Please try again.'
          : err?.message || 'Failed to rename passkey.';
      setRenameError(errText);
      setMessage({ type: 'error', text: errText });
    } finally {
      setIsSavingRename(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-16 overflow-x-clip">
      <ProfileSubPageNavbar
        title="Passkey"
        onBack={onBack}
        backTitle="Back to Security"
        backAriaLabel="Back to Security"
      />

      <div
        className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-4 sm:py-6 space-y-4"
        style={{
          paddingLeft: 'max(1rem, var(--safe-area-left, env(safe-area-inset-left, 0px)))',
          paddingRight: 'max(1rem, var(--safe-area-right, env(safe-area-inset-right, 0px)))'
        }}
      >
        {/* Feedback Alert if any */}
        {message && (
          <div
            className={`p-3.5 rounded-2xl text-xs font-semibold flex items-start gap-2.5 animate-in fade-in ${
              message.type === 'success'
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                : 'bg-red-50 border border-red-200 text-red-700'
            }`}
          >
            {message.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed min-w-0 flex-1 break-words">{message.text}</span>
          </div>
        )}

        {/* Browser / App Support Notice if unsupported */}
        {!isSupported && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {isNativeApp
                ? 'This installed Android app build is missing the native passkey bridge. Please update/rebuild the SmartRun APK to enable biometric passkeys.'
                : 'Your current browser does not support WebAuthn Passkeys. Please try Chrome, Edge, or Safari.'}
            </span>
          </div>
        )}

        {/* Registered passkeys section with Plus sign button (no text on button) */}
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-3">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2 min-w-0">
              <KeyRound className="w-4 h-4 text-slate-600 shrink-0" />
              <span className="truncate tabular-nums">Registered passkeys ({passkeys.length})</span>
            </h2>

            {/* Plus sign button to add passkey (don't add text) */}
            <button
              type="button"
              id="btn-add-passkey"
              onClick={handleCreatePasskey}
              disabled={isRegistering || !isSupported}
              title="Add passkey"
              aria-label="Add passkey"
              className="w-10 h-10 rounded-full bg-slate-900 hover:bg-black text-white flex items-center justify-center transition-all cursor-pointer active:scale-95 disabled:opacity-50 shrink-0 shadow-xs"
            >
              {isRegistering ? (
                <Loader2 className="w-4 h-4 animate-spin text-white" />
              ) : (
                <Plus className="w-4.5 h-4.5 stroke-[2.5]" />
              )}
            </button>
          </div>

          {isLoading && passkeys.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <Loader2 className="w-5 h-5 text-slate-400 animate-spin mx-auto" />
              <p className="text-xs font-medium text-slate-500">Loading saved passkeys...</p>
            </div>
          ) : passkeys.length === 0 ? (
            <div className="p-6 text-center space-y-1.5">
              <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <Fingerprint className="w-5 h-5" />
              </div>
              <p className="text-xs sm:text-sm font-semibold text-slate-700">No passkeys created yet</p>
              <p className="text-[11px] text-slate-400">
                Tap the + button above to add a passkey on this device.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {passkeys.map((pk) => {
                const isMobile = pk.deviceName?.toLowerCase().includes('android') || pk.deviceName?.toLowerCase().includes('iphone');
                const isEditing = editingId === pk.id;
                const displayName = pk.deviceName || 'Saved Passkey';
                const trimmedLen = editingName.trim().length;
                return (
                  <div
                    key={pk.id}
                    data-passkey-id={pk.id}
                    className={`p-3.5 sm:p-4 transition-colors ${isEditing ? 'bg-slate-50/80' : 'hover:bg-slate-50/50'}`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSaveRename(pk);
                        }}
                        className="space-y-2.5"
                      >
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
                            {isMobile ? <Smartphone className="w-4.5 h-4.5" /> : <Laptop className="w-4.5 h-4.5" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <label
                              htmlFor={`passkey-name-input-${pk.id}`}
                              className="block text-[11px] font-semibold text-slate-600 mb-1"
                            >
                              Rename passkey
                            </label>
                            <input
                              ref={renameInputRef}
                              id={`passkey-name-input-${pk.id}`}
                              type="text"
                              value={editingName}
                              onChange={(e) => {
                                setEditingName(e.target.value);
                                if (renameError) setRenameError(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.preventDefault();
                                  cancelRenamePasskey();
                                }
                              }}
                              maxLength={MAX_PASSKEY_NAME_LENGTH}
                              autoFocus
                              disabled={isSavingRename}
                              placeholder="e.g. My Phone, Work Laptop"
                              aria-label="Passkey name"
                              aria-invalid={Boolean(renameError)}
                              className={`w-full px-3 py-2 text-xs sm:text-sm font-semibold text-slate-900 bg-white border rounded-xl focus:outline-none focus:ring-2 disabled:opacity-60 ${
                                renameError
                                  ? 'border-red-400 focus:ring-red-500/15 focus:border-red-500'
                                  : 'border-slate-300 focus:ring-slate-900/15 focus:border-slate-900'
                              }`}
                            />
                          </div>
                        </div>

                        {renameError && (
                          <p role="alert" className="text-[11px] font-semibold text-red-600 pl-11.5">
                            {renameError}
                          </p>
                        )}

                        <div className="flex items-center justify-between gap-2 pl-11.5">
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {trimmedLen}/{MAX_PASSKEY_NAME_LENGTH}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={cancelRenamePasskey}
                              disabled={isSavingRename}
                              className="min-h-[34px] px-3 py-1.5 inline-flex items-center justify-center gap-1 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                              title="Cancel rename"
                              aria-label="Cancel rename"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Cancel</span>
                            </button>
                            <button
                              type="submit"
                              disabled={isSavingRename}
                              className="min-h-[34px] px-3.5 py-1.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                              title="Save passkey name"
                              aria-label="Save passkey name"
                            >
                              {isSavingRename ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                              )}
                              <span>{isSavingRename ? 'Saving...' : 'Save'}</span>
                            </button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <div className="flex items-center justify-between gap-2.5 sm:gap-3">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
                            {isMobile ? <Smartphone className="w-4.5 h-4.5" /> : <Laptop className="w-4.5 h-4.5" />}
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">{displayName}</p>
                            <p className="text-[11px] text-slate-500 truncate tabular-nums">
                              Added: {new Date(pk.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                            </p>
                          </div>
                        </div>

                        {confirmDeleteId === pk.id ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleDeletePasskey(pk.id)}
                              className="px-2.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors cursor-pointer"
                            >
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => startRenamePasskey(pk)}
                              disabled={isSavingRename}
                              data-action="edit-passkey"
                              className="min-h-[36px] px-2.5 py-1.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 hover:text-slate-900 border border-slate-200/80 rounded-xl transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                              title="Edit passkey name"
                              aria-label={`Edit ${displayName}`}
                            >
                              <Pencil className="w-3.5 h-3.5 shrink-0" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePasskey(pk.id)}
                              className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors cursor-pointer shrink-0"
                              title="Remove passkey"
                              aria-label={`Remove ${displayName}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* How Passkey work? Section */}
        <div className="bg-slate-100/80 rounded-2xl p-4 border border-slate-200/70 text-xs text-slate-600 space-y-2">
          <p className="font-bold text-slate-900 text-xs sm:text-sm">How Passkey work?</p>
          <ul className="list-disc pl-4 space-y-1.5 text-slate-600 leading-relaxed text-[11px] sm:text-xs">
            <li>When you sign in, selecting your email or username automatically displays your saved passkey in the autofill bar.</li>
            <li>Use your fingerprint, Face ID, or device screen lock to sign in instantly without typing passwords or waiting for SMS OTPs.</li>
            <li>Passkeys are protected by your device&apos;s biometric security chip and safely synced across devices via Google Password Manager, Apple iCloud, or Windows Hello.</li>
          </ul>
        </div>
      </div>
    </div>
  );
};
