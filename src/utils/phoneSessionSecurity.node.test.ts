import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  INTERNAL_PHONE_EMAIL_DOMAIN,
  isInternalPhoneEmail,
  isTransientNetworkAuthError,
  isTerminalRefreshError,
  shouldRedirectToLoginOnRefreshFailure
} from './phoneSessionSecurity';
import {
  MIN_RANDOM_PASSWORD_BYTES,
  generateRandomSupabasePassword,
  rotateInternalPhoneUserPasswords
} from './internalPasswordRotation';

test('isInternalPhoneEmail matches only strict @girirajpower.internal addresses', () => {
  assert.equal(INTERNAL_PHONE_EMAIL_DOMAIN, '@girirajpower.internal');
  assert.equal(isInternalPhoneEmail('p9876543210@girirajpower.internal'), true);
  assert.equal(isInternalPhoneEmail('phone_9876543210@girirajpower.internal'), true);
  assert.equal(isInternalPhoneEmail('  P9876543210@GIRIRAJPOWER.INTERNAL  '), true);

  assert.equal(isInternalPhoneEmail('customer@gmail.com'), false);
  assert.equal(isInternalPhoneEmail('girirajpower.internal@evil.com'), false);
  assert.equal(isInternalPhoneEmail('p9876543210@girirajpower.internal.evil.com'), false);
  assert.equal(isInternalPhoneEmail('@girirajpower.internal'), false);
  assert.equal(isInternalPhoneEmail(''), false);
  assert.equal(isInternalPhoneEmail(null), false);
});

test('generateRandomSupabasePassword produces >= 32 bytes CSPRNG entropy, never predictable', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const pw = generateRandomSupabasePassword();
    // 36 bytes encoded in base64url is 48 characters (> 43 chars minimum for 32 bytes)
    assert.ok(pw.length >= 43, `Expected >= 43 base64url chars, got ${pw.length}`);
    assert.ok(Buffer.from(pw, 'base64url').length >= MIN_RANDOM_PASSWORD_BYTES);
    assert.equal(pw.includes('GirirajPower'), false);
    assert.equal(seen.has(pw), false, 'Duplicate random password generated');
    seen.add(pw);
  }

  assert.throws(() => generateRandomSupabasePassword(16), /entropy/i);
  assert.throws(() => generateRandomSupabasePassword(31), /entropy/i);
  assert.equal(Buffer.from(generateRandomSupabasePassword(32), 'base64url').length, 32);
});

test('rotateInternalPhoneUserPasswords rotates only @girirajpower.internal users across pages', async () => {
  const page1Users = [
    { id: 'u-phone-1', email: 'p9876543210@girirajpower.internal' },
    { id: 'u-real-1', email: 'customer@gmail.com' },
    { id: 'u-phone-2', email: 'phone_9123456789@girirajpower.internal' }
  ];
  const page2Users = [
    { id: 'u-phone-3', email: 'P9000011111@GIRIRAJPOWER.INTERNAL' },
    { id: 'u-real-2', email: 'contractor@smartrun.in' },
    { id: 'u-phone-fail', email: 'p9888877777@girirajpower.internal' }
  ];

  const rotatedCalls: Array<{ id: string; password?: string }> = [];
  const mockAdmin = {
    async listUsers({ page }: { page?: number; perPage?: number } = {}) {
      if (page === 1) return { data: { users: page1Users }, error: null };
      if (page === 2) return { data: { users: page2Users }, error: null };
      return { data: { users: [] }, error: null };
    },
    async updateUserById(id: string, attrs: { password?: string }) {
      rotatedCalls.push({ id, password: attrs.password });
      if (id === 'u-phone-fail') {
        return { data: null, error: { message: 'simulated transient error' } };
      }
      return { data: { user: { id } }, error: null };
    }
  };

  // Dry run must NOT modify any user
  const dryReport = await rotateInternalPhoneUserPasswords(mockAdmin, { dryRun: true, perPage: 3 });
  assert.equal(dryReport.dryRun, true);
  assert.equal(dryReport.totalScanned, 6);
  assert.equal(dryReport.internalFound, 4);
  assert.equal(dryReport.skippedNonInternal, 2);
  assert.equal(dryReport.rotatedCount, 0);
  assert.equal(rotatedCalls.length, 0);

  // Live run rotates ONLY @girirajpower.internal users with unique >= 32 byte random passwords
  const report = await rotateInternalPhoneUserPasswords(mockAdmin, { dryRun: false, perPage: 3 });
  assert.equal(report.dryRun, false);
  assert.equal(report.totalScanned, 6);
  assert.equal(report.internalFound, 4);
  assert.equal(report.skippedNonInternal, 2);
  assert.equal(report.rotatedCount, 3);
  assert.equal(report.failedCount, 1);
  assert.deepEqual(report.failedUserIds, ['u-phone-fail']);

  const rotatedIds = rotatedCalls.map((c) => c.id);
  assert.deepEqual(rotatedIds, ['u-phone-1', 'u-phone-2', 'u-phone-3', 'u-phone-fail']);
  assert.equal(rotatedIds.includes('u-real-1'), false);
  assert.equal(rotatedIds.includes('u-real-2'), false);

  const uniquePasswords = new Set(rotatedCalls.map((c) => c.password));
  assert.equal(uniquePasswords.size, rotatedCalls.length);
  for (const call of rotatedCalls) {
    assert.ok(call.password && Buffer.from(call.password, 'base64url').length >= 32);
    assert.equal(call.password.includes('GirirajPower@'), false);
  }
});

test('refresh failure redirect policy redirects expired sessions to /login without kicking guests or offline users', () => {
  assert.equal(isTransientNetworkAuthError(new Error('TypeError: Failed to fetch')), true);
  assert.equal(isTransientNetworkAuthError({ message: 'Invalid Refresh Token: Refresh Token Not Found' }), false);
  assert.equal(isTerminalRefreshError({ message: 'Invalid Refresh Token' }), true);
  assert.equal(isTerminalRefreshError(new Error('Failed to fetch')), false);

  // Guest user with no saved session -> do NOT force redirect to /login
  assert.equal(
    shouldRedirectToLoginOnRefreshFailure({
      hadSavedSession: false,
      isLoggingOut: false,
      error: new Error('Auth session missing')
    }),
    false
  );

  // Logged-in user with expired/invalid refresh token -> redirect to /login for fresh Firebase OTP
  assert.equal(
    shouldRedirectToLoginOnRefreshFailure({
      hadSavedSession: true,
      isLoggingOut: false,
      error: new Error('Invalid Refresh Token: Already Used')
    }),
    true
  );

  // Logged-in user encountering a transient offline blip -> do NOT kick out
  assert.equal(
    shouldRedirectToLoginOnRefreshFailure({
      hadSavedSession: true,
      isLoggingOut: false,
      error: new Error('Failed to fetch')
    }),
    false
  );

  // Explicit sign-out already in progress -> do NOT double redirect
  assert.equal(
    shouldRedirectToLoginOnRefreshFailure({
      hadSavedSession: true,
      isLoggingOut: true,
      error: new Error('Invalid Refresh Token')
    }),
    false
  );
});

test('static security guardrail: zero deterministic phone passwords or client phone signInWithPassword exist in codebase', () => {
  const root = process.cwd();
  const checkedFiles = [
    'src/App.tsx',
    'src/services/supabaseService.ts',
    'src/services/firebaseAuthService.ts',
    'server.ts'
  ];

  for (const relPath of checkedFiles) {
    const content = fs.readFileSync(path.resolve(root, relPath), 'utf8');
    assert.equal(
      content.includes('GirirajPower@'),
      false,
      `Found prohibited legacy predictable password pattern in ${relPath}`
    );
    assert.equal(
      content.includes('deterministicPassword'),
      false,
      `Found prohibited deterministicPassword identifier in ${relPath}`
    );
  }

  // Client phone auth bridge and App.tsx must never call signInWithPassword
  const firebaseAuthSrc = fs.readFileSync(
    path.resolve(root, 'src/services/firebaseAuthService.ts'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.resolve(root, 'src/App.tsx'), 'utf8');
  assert.equal(firebaseAuthSrc.includes('signInWithPassword'), false);
  assert.equal(appSrc.includes('signInWithPassword'), false);
});
