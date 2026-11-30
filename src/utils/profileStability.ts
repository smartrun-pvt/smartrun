import type { UserProfile } from '../types';

/**
 * Normalizes any Indian phone string ("+91 98300...", "9198300...", "098300...", "98300...")
 * into a deterministic 10-digit string so UI comparisons never flicker between formats.
 */
export function normalizeStablePhone(val?: string | null): string {
  if (!val) return '';
  let cleaned = String(val).trim();
  if (cleaned.startsWith('+91')) {
    cleaned = cleaned.slice(3).trim();
  } else if (cleaned.startsWith('0091')) {
    cleaned = cleaned.slice(4).trim();
  } else if (cleaned.startsWith('91') && cleaned.replace(/\D/g, '').length > 10) {
    cleaned = cleaned.slice(2).trim();
  }
  cleaned = cleaned.replace(/[\s\-()]/g, '');
  cleaned = cleaned.replace(/^0+/, '');
  return cleaned;
}

/**
 * Formats a stored phone value deterministically for display ("+91 XXXXXXXXXX"),
 * preventing format flicker across cache, auth metadata, and database reads.
 */
export function formatStableDisplayPhone(rawPhone?: string | null): string {
  const trimmed = String(rawPhone || '').trim();
  if (!trimmed) return '';
  const cleaned = normalizeStablePhone(trimmed);
  if (cleaned.length === 10) {
    return `+91 ${cleaned}`;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 10) {
    return `+91 ${digits.slice(-10)}`;
  }
  if (trimmed.startsWith('+')) return trimmed;
  return `+91 ${digits || trimmed}`;
}

/**
 * Safely merges an incoming UserProfile update with the previous profile state:
 * - For the same user ID, never wipes an already-resolved phone/name/email to empty
 *   while background Supabase fetches or auth metadata refreshes are in flight.
 * - Normalizes phone formatting before comparison.
 * - Returns the exact `prev` reference when no visible field changed, avoiding
 *   unnecessary React re-renders and phone number flicker on Android WebView.
 */
export function mergeStableUserProfile(
  prev: UserProfile | null,
  incoming: Partial<UserProfile>,
  options?: { allowClearPhone?: boolean }
): UserProfile {
  const resolvedId = incoming.id || prev?.id;
  const sameUser = Boolean(prev && prev.id && resolvedId && prev.id === resolvedId);
  const prevPhone = sameUser ? normalizeStablePhone(prev?.phone) : '';
  const nextPhoneRaw = incoming.phone !== undefined ? normalizeStablePhone(incoming.phone) : '';

  const resolvedPhone = options?.allowClearPhone
    ? nextPhoneRaw
    : nextPhoneRaw || prevPhone;

  const prevEmail = sameUser ? (prev?.email || '') : '';
  const incomingEmail =
    incoming.email && !incoming.email.includes('@girirajpower.internal')
      ? incoming.email
      : '';
  const resolvedEmail = incomingEmail || prevEmail;

  const prevName = sameUser ? (prev?.name || '') : '';
  const incomingName = incoming.name && incoming.name.trim() ? incoming.name.trim() : '';
  const resolvedName =
    incomingName && incomingName !== 'Customer'
      ? incomingName
      : prevName && prevName !== 'Customer'
      ? prevName
      : incomingName || prevName || 'Customer';

  const resolvedPhoneVerified =
    nextPhoneRaw
      ? incoming.phoneVerified !== undefined
        ? Boolean(incoming.phoneVerified)
        : true
      : sameUser
      ? Boolean(prev?.phoneVerified || resolvedPhone)
      : Boolean(incoming.phoneVerified);

  const merged: UserProfile = {
    ...(sameUser && prev ? prev : ({} as UserProfile)),
    ...incoming,
    id: resolvedId,
    name: resolvedName,
    phone: resolvedPhone,
    phoneVerified: resolvedPhoneVerified,
    email: resolvedEmail,
    emailVerified:
      incoming.emailVerified !== undefined
        ? Boolean(incoming.emailVerified)
        : sameUser
        ? Boolean(prev?.emailVerified || resolvedEmail)
        : Boolean(resolvedEmail),
    dob: incoming.dob !== undefined && incoming.dob !== '' ? incoming.dob : (sameUser ? prev?.dob : incoming.dob),
    photoURL: incoming.photoURL || (sameUser ? prev?.photoURL : undefined),
    walletBalance: incoming.walletBalance ?? (sameUser ? prev?.walletBalance : 0) ?? 0,
    refundBalance: incoming.refundBalance ?? (sameUser ? prev?.refundBalance : 0) ?? 0,
    cashbackBalance: incoming.cashbackBalance ?? (sameUser ? prev?.cashbackBalance : 0) ?? 0,
  };

  if (
    sameUser &&
    prev &&
    prev.id === merged.id &&
    prev.name === merged.name &&
    normalizeStablePhone(prev.phone) === merged.phone &&
    Boolean(prev.phoneVerified) === Boolean(merged.phoneVerified) &&
    (prev.email || '') === (merged.email || '') &&
    Boolean(prev.emailVerified) === Boolean(merged.emailVerified) &&
    (prev.dob || '') === (merged.dob || '') &&
    (prev.photoURL || '') === (merged.photoURL || '') &&
    (prev.walletBalance ?? 0) === (merged.walletBalance ?? 0) &&
    (prev.refundBalance ?? 0) === (merged.refundBalance ?? 0) &&
    (prev.cashbackBalance ?? 0) === (merged.cashbackBalance ?? 0)
  ) {
    return prev;
  }

  return merged;
}

/**
 * Determines whether a non-admin profile read from Supabase actually had leaked
 * admin data that requires a one-time cloud heal write. Returning false on clean
 * profiles prevents infinite fetch -> updateUser -> USER_UPDATED -> fetch loops.
 */
export function shouldRunOneTimeProfileHeal(params: {
  isUserAdmin: boolean;
  userId: string;
  hadCorruptedAdminPhone: boolean;
  hadCorruptedAdminName: boolean;
  alreadyHealedUserIds: Set<string>;
}): boolean {
  if (params.isUserAdmin) return false;
  if (!params.userId) return false;
  if (params.alreadyHealedUserIds.has(params.userId)) return false;
  return params.hadCorruptedAdminPhone || params.hadCorruptedAdminName;
}
