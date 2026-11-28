#!/usr/bin/env npx tsx
/**
 * One-off security migration script:
 * Rotates every `@girirajpower.internal` Supabase Auth user's password to a
 * fresh 36-byte cryptographically random value so legacy predictable phone
 * passwords can no longer be used with signInWithPassword.
 *
 * Usage:
 *   SUPABASE_URL=https://<project>.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
 *   npx tsx scripts/rotate-internal-phone-passwords.ts [--dry-run]
 */

import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { rotateInternalPhoneUserPasswords } from '../src/utils/internalPasswordRotation';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!url) {
    console.error('Error: SUPABASE_URL (or VITE_SUPABASE_URL) is required.');
    process.exit(1);
  }
  if (!serviceRoleKey || serviceRoleKey.length < 20) {
    console.error('Error: Valid SUPABASE_SERVICE_ROLE_KEY is required to rotate user passwords.');
    process.exit(1);
  }

  const adminClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });

  console.log(
    `[Password Rotation] Starting ${dryRun ? 'DRY RUN ' : ''}scan for @girirajpower.internal accounts...`
  );

  const report = await rotateInternalPhoneUserPasswords(adminClient.auth.admin as any, { dryRun });

  console.log('[Password Rotation] Completed:', JSON.stringify(report, null, 2));

  if (report.failedCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[Password Rotation] Fatal error:', err?.message || err);
  process.exit(1);
});
