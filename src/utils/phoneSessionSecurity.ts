/**
 * Client- and server-safe helpers for internal phone-login account detection
 * and terminal session-refresh handling.
 *
 * Security invariant: Client code must NEVER compute or contain a Supabase
 * password for @girirajpower.internal phone accounts. Phone sessions are minted
 * exclusively on the server after verified OTP proof and refreshed via
 * supabase.auth.refreshSession() using the stored refresh token.
 */

export const INTERNAL_PHONE_EMAIL_DOMAIN = '@girirajpower.internal';
export const SESSION_EXPIRED_EVENT = 'smartrun:session-expired';

/**
 * Returns true strictly when an email address belongs to the reserved internal
 * phone-login domain (`@girirajpower.internal`).
 */
export function isInternalPhoneEmail(email?: string | null): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf('@');
  if (atIndex <= 0) return false;
  return normalized.slice(atIndex) === INTERNAL_PHONE_EMAIL_DOMAIN;
}

/**
 * Detects transient network / offline errors where a refresh token may still be
 * valid once connectivity returns.
 */
export function isTransientNetworkAuthError(error: unknown): boolean {
  if (!error) return false;
  const raw =
    typeof error === 'string'
      ? error
      : typeof (error as any)?.message === 'string'
        ? (error as any).message
        : String(error);
  const msg = raw.toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('err_network') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('timed out') ||
    msg.includes('aborterror')
  );
}

/**
 * Returns true when a failed refreshSession() call indicates a missing,
 * expired, or revoked refresh token rather than a temporary offline blip.
 */
export function isTerminalRefreshError(error: unknown): boolean {
  if (!error) return true;
  if (isTransientNetworkAuthError(error)) return false;
  return true;
}

export interface RefreshFailureDecisionInput {
  hadSavedSession: boolean;
  isLoggingOut: boolean;
  error?: unknown;
}

/**
 * Determines whether a failed supabase.auth.refreshSession() should clear local
 * session state and redirect the user to /login for a fresh Firebase OTP.
 *
 * - Never redirects guest visitors who have no saved session.
 * - Never triggers duplicate redirects while an explicit sign-out is in progress.
 * - Avoids kicking users out on transient offline/network errors.
 */
export function shouldRedirectToLoginOnRefreshFailure(
  input: RefreshFailureDecisionInput
): boolean {
  if (!input.hadSavedSession || input.isLoggingOut) {
    return false;
  }
  return isTerminalRefreshError(input.error);
}
