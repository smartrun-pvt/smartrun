import crypto from 'node:crypto';
import { isInternalPhoneEmail } from './phoneSessionSecurity';

export const MIN_RANDOM_PASSWORD_BYTES = 32;
export const DEFAULT_RANDOM_PASSWORD_BYTES = 36;

/**
 * Generates a cryptographically strong random Supabase password (>= 32 bytes
 * of CSPRNG entropy) exclusively on the server. Never derived from a phone
 * number or any predictable input.
 */
export function generateRandomSupabasePassword(
  byteLength = DEFAULT_RANDOM_PASSWORD_BYTES
): string {
  if (!Number.isInteger(byteLength) || byteLength < MIN_RANDOM_PASSWORD_BYTES) {
    throw new Error(
      `Password entropy must be an integer >= ${MIN_RANDOM_PASSWORD_BYTES} bytes.`
    );
  }
  return crypto.randomBytes(byteLength).toString('base64url');
}

export interface SupabaseAdminUserRecord {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, any> | null;
}

export interface SupabaseAuthAdminLike {
  listUsers: (params?: {
    page?: number;
    perPage?: number;
  }) => Promise<{ data?: { users?: SupabaseAdminUserRecord[] } | null; error?: any }>;
  updateUserById: (
    id: string,
    attributes: { password?: string; email_confirm?: boolean; user_metadata?: Record<string, any> }
  ) => Promise<{ data?: any; error?: any }>;
}

export interface InternalPasswordRotationOptions {
  dryRun?: boolean;
  perPage?: number;
  maxPages?: number;
}

export interface InternalPasswordRotationReport {
  dryRun: boolean;
  pagesScanned: number;
  totalScanned: number;
  internalFound: number;
  rotatedCount: number;
  failedCount: number;
  skippedNonInternal: number;
  failedUserIds: string[];
}

/**
 * Paginates through Supabase Auth users and rotates every `@girirajpower.internal`
 * account password to a fresh random 36-byte CSPRNG value.
 *
 * Non-internal accounts (real email/password or Google OAuth users) are never modified.
 * Generated passwords are never logged or returned in the report.
 */
export async function rotateInternalPhoneUserPasswords(
  adminAuth: SupabaseAuthAdminLike,
  options: InternalPasswordRotationOptions = {}
): Promise<InternalPasswordRotationReport> {
  const dryRun = Boolean(options.dryRun);
  const perPage = Math.max(1, Math.min(1000, Math.floor(options.perPage ?? 1000)));
  const maxPages = Math.max(1, Math.min(500, Math.floor(options.maxPages ?? 200)));

  const report: InternalPasswordRotationReport = {
    dryRun,
    pagesScanned: 0,
    totalScanned: 0,
    internalFound: 0,
    rotatedCount: 0,
    failedCount: 0,
    skippedNonInternal: 0,
    failedUserIds: []
  };

  const seenIds = new Set<string>();

  for (let page = 1; page <= maxPages; page++) {
    const { data, error } = await adminAuth.listUsers({ page, perPage });
    if (error) {
      throw new Error(
        `Failed to list Supabase Auth users on page ${page}: ${error?.message || String(error)}`
      );
    }

    const users = Array.isArray(data?.users) ? data.users : [];
    report.pagesScanned += 1;

    if (users.length === 0) {
      break;
    }

    for (const user of users) {
      if (!user?.id || seenIds.has(user.id)) continue;
      seenIds.add(user.id);
      report.totalScanned += 1;

      if (!isInternalPhoneEmail(user.email)) {
        report.skippedNonInternal += 1;
        continue;
      }

      report.internalFound += 1;

      if (dryRun) {
        continue;
      }

      try {
        const freshPassword = generateRandomSupabasePassword();
        const updateRes = await adminAuth.updateUserById(user.id, {
          password: freshPassword
        });
        if (updateRes?.error) {
          report.failedCount += 1;
          report.failedUserIds.push(user.id);
        } else {
          report.rotatedCount += 1;
        }
      } catch {
        report.failedCount += 1;
        report.failedUserIds.push(user.id);
      }
    }

    if (users.length < perPage) {
      break;
    }
  }

  return report;
}
