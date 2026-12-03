import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NATIVE_APP_NOT_AUTHORIZED_MESSAGE,
  NATIVE_PENDING_PHONE_OTP_STORAGE_KEY,
  NATIVE_PENDING_PHONE_OTP_TTL_MS,
  buildNativeOtpBreadcrumbMessage,
  canRestoreNativeOtpSessionForPhone,
  computeResendCooldownRemainingSeconds,
  createPendingOtpSessionStore,
  isNativeAppAuthorizationErrorCode,
  isPendingNativeOtpSessionExpired,
  logNativeOtpBreadcrumb,
  parseNativePendingOtpSession,
  resolveNativePhoneAuthErrorMessage,
  serializeNativePendingOtpSession,
  shouldClearPendingSessionOnPhoneChange,
  type PendingOtpDurableAdapter
} from './nativePhoneOtpResilience';

function createMemoryDurableAdapter(initial?: Record<string, string>) {
  const memory = new Map<string, string>(Object.entries(initial || {}));
  const preferences = new Map<string, string>(Object.entries(initial || {}));

  const adapter: PendingOtpDurableAdapter = {
    getItem: (key) => (memory.has(key) ? memory.get(key)! : null),
    getItemAsync: async (key) => {
      if (memory.has(key)) return memory.get(key)!;
      if (preferences.has(key)) {
        const val = preferences.get(key)!;
        memory.set(key, val);
        return val;
      }
      return null;
    },
    setItem: (key, value) => {
      memory.set(key, value);
      preferences.set(key, value);
    },
    removeItem: (key) => {
      memory.delete(key);
      preferences.delete(key);
    }
  };

  return {
    adapter,
    simulateAndroidProcessKill: () => {
      // Simulates Android killing the WebView/process while Capacitor Preferences survives
      memory.clear();
    },
    hasPreferenceKey: (key: string) => preferences.has(key),
    rawPreferenceValue: (key: string) => preferences.get(key) ?? null
  };
}

test('persists { phone10, verificationId, sentAt } in durableStorage and survives Android process recreation', async () => {
  const harness = createMemoryDurableAdapter();
  const store = createPendingOtpSessionStore(harness.adapter);
  const sentAt = 1_700_000_000_000;

  const saved = store.save(
    {
      phone10: '9876543210',
      verificationId: 'verif-native-playstore-123',
      sentAt
    },
    sentAt
  );

  assert.ok(saved);
  assert.equal(saved.phone10, '9876543210');
  assert.equal(saved.verificationId, 'verif-native-playstore-123');
  assert.equal(saved.sentAt, sentAt);

  const rawJson = harness.rawPreferenceValue(NATIVE_PENDING_PHONE_OTP_STORAGE_KEY);
  assert.ok(rawJson);
  const parsedRaw = JSON.parse(rawJson);
  assert.equal(parsedRaw.phone10, '9876543210');
  assert.equal(parsedRaw.verificationId, 'verif-native-playstore-123');
  assert.equal(parsedRaw.sentAt, sentAt);

  // Android kills WebView memory; sync read misses, async Preferences read restores it
  harness.simulateAndroidProcessKill();
  assert.equal(store.readSync(sentAt + 15_000), null);

  const restored = await store.readAsync(sentAt + 15_000);
  assert.ok(restored);
  assert.equal(restored.phone10, '9876543210');
  assert.equal(restored.verificationId, 'verif-native-playstore-123');
  assert.equal(restored.sentAt, sentAt);
});

test('expires persisted OTP session strictly after 10 minutes and clears stale record from durableStorage', async () => {
  const harness = createMemoryDurableAdapter();
  const store = createPendingOtpSessionStore(harness.adapter);
  const sentAt = 1_700_000_000_000;

  store.save(
    {
      phone10: '9876543210',
      verificationId: 'verif-ttl-test',
      sentAt
    },
    sentAt
  );

  // Valid at 9 minutes 59 seconds
  assert.equal(isPendingNativeOtpSessionExpired(sentAt, sentAt + NATIVE_PENDING_PHONE_OTP_TTL_MS - 1_000), false);
  const stillValid = await store.readAsync(sentAt + NATIVE_PENDING_PHONE_OTP_TTL_MS - 1_000);
  assert.ok(stillValid);
  assert.equal(stillValid.verificationId, 'verif-ttl-test');

  // Expired at 10 minutes 1 millisecond -> returns null and purges durableStorage
  assert.equal(isPendingNativeOtpSessionExpired(sentAt, sentAt + NATIVE_PENDING_PHONE_OTP_TTL_MS + 1), true);
  const expired = await store.readAsync(sentAt + NATIVE_PENDING_PHONE_OTP_TTL_MS + 1);
  assert.equal(expired, null);
  assert.equal(harness.hasPreferenceKey(NATIVE_PENDING_PHONE_OTP_STORAGE_KEY), false);
});

test('rejects malformed or tampered future-skewed persisted sessions', () => {
  const now = 1_700_000_000_000;

  const badJson = parseNativePendingOtpSession('{not-json', now);
  assert.equal(badJson.session, null);
  assert.equal(badJson.malformed, true);

  const missingVerificationId = parseNativePendingOtpSession(
    JSON.stringify({ phone10: '9876543210', verificationId: '', sentAt: now }),
    now
  );
  assert.equal(missingVerificationId.session, null);
  assert.equal(missingVerificationId.malformed, true);

  // Tampered timestamp 5 minutes in the future must be treated as expired
  const tamperedFuture = parseNativePendingOtpSession(
    JSON.stringify({ phone10: '9876543210', verificationId: 'vid-1', sentAt: now + 5 * 60 * 1000 }),
    now
  );
  assert.equal(tamperedFuture.session, null);
  assert.equal(tamperedFuture.expired, true);

  assert.equal(serializeNativePendingOtpSession({ phone10: '12345', verificationId: 'vid' }), null);
});

test('canRestoreNativeOtpSessionForPhone restores OTP-entry step and Resend OTP countdown on mount/appStateChange', () => {
  const sentAt = 1_700_000_000_000;
  const session = {
    phone10: '9876543210',
    verificationId: 'vid-restore-1',
    sentAt,
    phone: '+919876543210',
    provider: 'firebase' as const,
    channel: 'native' as const,
    purpose: 'login' as const,
    createdAt: sentAt
  };

  // 1. Empty identifier (cold relaunch): restores last phone and 35s countdown after 25s elapsed
  const coldLaunch = canRestoreNativeOtpSessionForPhone({
    session,
    enteredIdentifier: '',
    authStep: 'primary',
    hasCompletedAuth: false,
    isBusy: false,
    nowMs: sentAt + 25_000
  });
  assert.equal(coldLaunch.shouldRestore, true);
  assert.equal(coldLaunch.phone10, '9876543210');
  assert.equal(coldLaunch.phoneE164, '+919876543210');
  assert.equal(coldLaunch.verificationId, 'vid-restore-1');
  assert.equal(coldLaunch.resendCooldownSeconds, 35);

  // 2. Matching entered phone (+91 format) 2 minutes later: still within 10-min OTP validity, cooldown = 0
  const resumedAfterCooldown = canRestoreNativeOtpSessionForPhone({
    session,
    enteredIdentifier: '+91 9876543210',
    authStep: 'primary',
    hasCompletedAuth: false,
    isBusy: false,
    nowMs: sentAt + 120_000
  });
  assert.equal(resumedAfterCooldown.shouldRestore, true);
  assert.equal(resumedAfterCooldown.resendCooldownSeconds, 0);

  // 3. Different phone entered: must NOT restore
  const differentPhone = canRestoreNativeOtpSessionForPhone({
    session,
    enteredIdentifier: '9123456789',
    authStep: 'primary',
    hasCompletedAuth: false,
    isBusy: false,
    nowMs: sentAt + 10_000
  });
  assert.equal(differentPhone.shouldRestore, false);

  // 4. Email entered: must NOT restore
  const emailTyped = canRestoreNativeOtpSessionForPhone({
    session,
    enteredIdentifier: 'customer@example.com',
    authStep: 'primary',
    hasCompletedAuth: false,
    isBusy: false,
    nowMs: sentAt + 10_000
  });
  assert.equal(emailTyped.shouldRestore, false);

  // 5. Expired (> 10 minutes): must NOT restore
  const expiredRestore = canRestoreNativeOtpSessionForPhone({
    session,
    enteredIdentifier: '',
    authStep: 'primary',
    hasCompletedAuth: false,
    isBusy: false,
    nowMs: sentAt + NATIVE_PENDING_PHONE_OTP_TTL_MS + 1_000
  });
  assert.equal(expiredRestore.shouldRestore, false);

  // 6. profile_update purpose or completed auth: must NOT restore on login screen
  const profileUpdateLeak = canRestoreNativeOtpSessionForPhone({
    session: { ...session, purpose: 'profile_update' },
    enteredIdentifier: '',
    authStep: 'primary',
    hasCompletedAuth: false,
    isBusy: false,
    nowMs: sentAt + 5_000
  });
  assert.equal(profileUpdateLeak.shouldRestore, false);
});

test('computeResendCooldownRemainingSeconds clamps cleanly to [0, 60]', () => {
  const sentAt = 1_700_000_000_000;
  assert.equal(computeResendCooldownRemainingSeconds(sentAt, sentAt), 60);
  assert.equal(computeResendCooldownRemainingSeconds(sentAt, sentAt + 19_900), 41);
  assert.equal(computeResendCooldownRemainingSeconds(sentAt, sentAt + 60_000), 0);
  assert.equal(computeResendCooldownRemainingSeconds(sentAt, sentAt + 300_000), 0);
});

test('clears persisted session on verify success, logout, or phone change', async () => {
  const harness = createMemoryDurableAdapter();
  const store = createPendingOtpSessionStore(harness.adapter);
  const now = 1_700_000_000_000;

  store.save({ phone10: '9876543210', verificationId: 'vid-clear', sentAt: now }, now);
  assert.ok(await store.readAsync(now + 1_000));

  // Verify success / logout calls store.clear()
  store.clear();
  assert.equal(await store.readAsync(now + 2_000), null);
  assert.equal(harness.hasPreferenceKey(NATIVE_PENDING_PHONE_OTP_STORAGE_KEY), false);

  // Phone change detection
  assert.equal(
    shouldClearPendingSessionOnPhoneChange({ pendingPhone10: '9876543210', nextIdentifier: '9876543210' }),
    false
  );
  assert.equal(
    shouldClearPendingSessionOnPhoneChange({ pendingPhone10: '9876543210', nextIdentifier: '+919876543210' }),
    false
  );
  assert.equal(
    shouldClearPendingSessionOnPhoneChange({ pendingPhone10: '9876543210', nextIdentifier: '9876543211' }),
    true
  );
  assert.equal(
    shouldClearPendingSessionOnPhoneChange({ pendingPhone10: '9876543210', nextIdentifier: '' }),
    true
  );
  assert.equal(
    shouldClearPendingSessionOnPhoneChange({ pendingPhone10: '9876543210', nextIdentifier: 'user@smartrun.in' }),
    true
  );
});

test('returns exact Play Store guidance message for native auth/app-not-authorized and auth/missing-client-identifier', () => {
  assert.equal(isNativeAppAuthorizationErrorCode('auth/app-not-authorized'), true);
  assert.equal(isNativeAppAuthorizationErrorCode('auth/missing-client-identifier'), true);
  assert.equal(isNativeAppAuthorizationErrorCode('auth/invalid-verification-code'), false);

  assert.equal(
    resolveNativePhoneAuthErrorMessage('auth/app-not-authorized', true),
    'This app build is not registered for sign-in. Please update the app from Play Store or contact support.'
  );
  assert.equal(
    resolveNativePhoneAuthErrorMessage('auth/missing-client-identifier', true),
    'This app build is not registered for sign-in. Please update the app from Play Store or contact support.'
  );
  assert.equal(
    NATIVE_APP_NOT_AUTHORIZED_MESSAGE,
    'This app build is not registered for sign-in. Please update the app from Play Store or contact support.'
  );
  // Web platform does not override web-specific diagnostics
  assert.equal(resolveNativePhoneAuthErrorMessage('auth/app-not-authorized', false), null);
});

test('logs native breadcrumbs to console and Crashlytics while never leaking phone numbers or OTP codes', () => {
  const infoLogs: string[] = [];
  const warnLogs: string[] = [];
  const crashlyticsLogs: string[] = [];

  const sinks = {
    consoleInfo: (msg: string) => {
      infoLogs.push(msg);
    },
    consoleWarn: (msg: string) => {
      warnLogs.push(msg);
    },
    crashlyticsLog: (msg: string) => {
      crashlyticsLogs.push(msg);
    }
  };

  logNativeOtpBreadcrumb('send_start', undefined, sinks);
  logNativeOtpBreadcrumb('code_sent', undefined, sinks);
  logNativeOtpBreadcrumb('auto_verified', undefined, sinks);
  logNativeOtpBreadcrumb('failed', { errorCode: 'auth/app-not-authorized' }, sinks);
  logNativeOtpBreadcrumb('timeout', { source: 'send_watchdog' }, sinks);

  assert.deepEqual(infoLogs, [
    '[NativePhoneOTP] step=send_start',
    '[NativePhoneOTP] step=code_sent',
    '[NativePhoneOTP] step=auto_verified'
  ]);
  assert.deepEqual(warnLogs, [
    '[NativePhoneOTP] step=failed errorCode=auth/app-not-authorized',
    '[NativePhoneOTP] step=timeout source=send_watchdog'
  ]);
  assert.equal(crashlyticsLogs.length, 5);

  // Even if raw input accidentally includes a phone number or 6-digit OTP, sanitizer redacts it completely
  const sanitized = buildNativeOtpBreadcrumbMessage('failed', {
    errorCode: 'failed for +919876543210 otp=482910'
  });
  assert.equal(sanitized.includes('9876543210'), false);
  assert.equal(sanitized.includes('482910'), false);
  assert.equal(sanitized.includes('[REDACTED]'), true);
});

test('Firebase Crashlytics SDK is installed and wired across package.json, Android Gradle, Capacitor, and ProGuard', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = process.cwd();

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies?.['@capacitor-firebase/crashlytics'], 'package.json must include @capacitor-firebase/crashlytics');

  const rootGradle = fs.readFileSync(path.join(root, 'android/build.gradle'), 'utf8');
  assert.match(rootGradle, /com\.google\.firebase:firebase-crashlytics-gradle/);

  const appGradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
  assert.match(appGradle, /apply plugin:\s*['"]com\.google\.firebase\.crashlytics['"]/);
  assert.match(appGradle, /com\.google\.firebase:firebase-crashlytics/);

  const varsGradle = fs.readFileSync(path.join(root, 'android/variables.gradle'), 'utf8');
  assert.match(varsGradle, /firebaseCrashlyticsVersion\s*=\s*['"]19\.4\.1['"]/);

  const capSettings = fs.readFileSync(path.join(root, 'android/capacitor.settings.gradle'), 'utf8');
  assert.match(capSettings, /:capacitor-firebase-crashlytics/);

  const capBuild = fs.readFileSync(path.join(root, 'android/app/capacitor.build.gradle'), 'utf8');
  assert.match(capBuild, /:capacitor-firebase-crashlytics/);

  const proguard = fs.readFileSync(path.join(root, 'android/app/proguard-rules.pro'), 'utf8');
  assert.match(proguard, /io\.capawesome\.capacitorjs\.plugins\.firebase\.crashlytics\.\*\*/);
});
