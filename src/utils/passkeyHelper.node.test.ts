import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PASSKEY_NAME_LENGTH,
  formatPasskeyError,
  mergePasskeyRecords,
  normalizeAndroidCredentialOptions,
  sanitizePasskeyDeviceName,
  sanitizePasskeyRecordForStorage
} from './passkeyHelper.ts';

test('sanitizePasskeyDeviceName trims and normalizes valid custom passkey names', () => {
  const res = sanitizePasskeyDeviceName('   Hasib\'s   Pixel   9   Pro  ');
  assert.equal(res.valid, true);
  assert.equal(res.name, "Hasib's Pixel 9 Pro");
});

test('sanitizePasskeyDeviceName strips control characters cleanly', () => {
  const res = sanitizePasskeyDeviceName('Work\t\nLaptop\u0000 2026');
  assert.equal(res.valid, true);
  assert.equal(res.name, 'WorkLaptop 2026');
});

test('sanitizePasskeyDeviceName rejects empty, whitespace-only, and non-string values', () => {
  assert.equal(sanitizePasskeyDeviceName('').valid, false);
  assert.equal(sanitizePasskeyDeviceName('     ').valid, false);
  assert.equal(sanitizePasskeyDeviceName(null).valid, false);
  assert.equal(sanitizePasskeyDeviceName(12345).valid, false);
});

test('sanitizePasskeyDeviceName enforces max length strictly', () => {
  const exact = 'a'.repeat(MAX_PASSKEY_NAME_LENGTH);
  assert.equal(sanitizePasskeyDeviceName(exact).valid, true);

  const tooLong = 'a'.repeat(MAX_PASSKEY_NAME_LENGTH + 1);
  const res = sanitizePasskeyDeviceName(tooLong);
  assert.equal(res.valid, false);
  assert.match(res.error || '', /60 characters/);
});

test('sanitizePasskeyRecordForStorage removes all undefined properties so Firestore setDoc never fails', () => {
  const sanitized = sanitizePasskeyRecordForStorage({
    id: 'cred-123',
    publicKey: 'pk-base64url',
    userId: 'user-abc',
    userName: 'Hasib',
    userEmail: undefined,
    userPhone: '+919876543210',
    counter: 3,
    transports: ['internal', '', 'hybrid'],
    deviceName: 'Pixel 9',
    createdAt: '2026-11-28T10:00:00.000Z',
    lastUsedAt: undefined
  });

  assert.ok(sanitized);
  assert.equal('userEmail' in sanitized, false);
  assert.equal('lastUsedAt' in sanitized, false);
  assert.equal(sanitized.userPhone, '+919876543210');
  assert.deepEqual(sanitized.transports, ['internal', 'hybrid']);
  assert.equal(
    Object.values(sanitized).some((v) => v === undefined),
    false
  );

  // Invalid record missing required fields is dropped
  assert.equal(sanitizePasskeyRecordForStorage({ id: 'only-id' }), null);
});

test('mergePasskeyRecords deduplicates across linked IDs and preserves custom names and newest counter', () => {
  const merged = mergePasskeyRecords(
    [
      {
        id: 'cred-1',
        publicKey: 'pk1',
        userId: 'uid_9876543210',
        counter: 2,
        deviceName: 'My Android Phone',
        createdAt: '2026-11-20T10:00:00.000Z',
        lastUsedAt: '2026-11-25T10:00:00.000Z'
      }
    ],
    [
      {
        id: 'cred-1',
        publicKey: 'pk1',
        userId: 'uuid-master',
        counter: 5,
        deviceName: 'Renamed Pixel',
        createdAt: '2026-11-20T10:00:00.000Z',
        lastUsedAt: '2026-11-28T10:00:00.000Z'
      },
      {
        id: 'cred-2',
        publicKey: 'pk2',
        userId: 'uuid-master',
        counter: 0,
        deviceName: 'Work Laptop',
        createdAt: '2026-11-27T10:00:00.000Z'
      }
    ]
  );

  assert.equal(merged.length, 2);
  // Sorted newest createdAt first
  assert.equal(merged[0].id, 'cred-2');
  assert.equal(merged[1].id, 'cred-1');
  assert.equal(merged[1].counter, 5);
  assert.equal(merged[1].deviceName, 'Renamed Pixel');
});

test('normalizeAndroidCredentialOptions strips empty hints, orders ES256/RS256 first, and cleans credentials', () => {
  const regNormalized = normalizeAndroidCredentialOptions(
    {
      rp: { id: 'smartrun.in', name: 'SmartRun' },
      challenge: 'abc',
      hints: [],
      pubKeyCredParams: [
        { alg: -8, type: 'public-key' },
        { alg: -257, type: 'public-key' },
        { alg: -7, type: 'public-key' }
      ],
      excludeCredentials: [{ id: 'cred-1', transports: ['internal'] }]
    },
    'register'
  );

  assert.equal('hints' in regNormalized, false);
  assert.deepEqual(
    regNormalized.pubKeyCredParams.map((p: any) => p.alg),
    [-7, -257, -8]
  );
  assert.equal((regNormalized.excludeCredentials[0] as { type?: string }).type, 'public-key');

  const loginNormalized = normalizeAndroidCredentialOptions(
    {
      rpId: 'smartrun.in',
      challenge: 'xyz',
      hints: [],
      allowCredentials: []
    },
    'login'
  );
  assert.equal('hints' in loginNormalized, false);
  assert.equal('allowCredentials' in loginNormalized, false);
});

test('formatPasskeyError handles Jetpack Credential Manager DOM error URIs, NO_CREATE_OPTION, and network errors', () => {
  const secErr = formatPasskeyError(
    {
      name: 'CreatePublicKeyCredentialDomException',
      domError: 'androidx.credentials.TYPE_SECURITY_ERROR',
      message: 'Failed'
    },
    { isNativeApp: true, mode: 'register' }
  );
  assert.equal(secErr.isCancelled, false);
  assert.match(secErr.message || '', /Digital Asset Links/i);

  const dupErr = formatPasskeyError(
    {
      name: 'CreatePublicKeyCredentialDomException',
      domError: 'androidx.credentials.TYPE_INVALID_STATE_ERROR',
      message: 'Duplicate'
    },
    { isNativeApp: true, mode: 'register' }
  );
  assert.match(dupErr.message || '', /already saved/i);

  const noCreate = formatPasskeyError(
    {
      name: 'CreateCredentialNoCreateOptionException',
      code: 'NO_CREATE_OPTION',
      message: 'No create options'
    },
    { isNativeApp: true, mode: 'register' }
  );
  assert.match(noCreate.message || '', /Google Password Manager/i);

  const corsErr = formatPasskeyError(
    {
      name: 'TypeError',
      message: 'Failed to fetch'
    },
    { isNativeApp: true, mode: 'register' }
  );
  assert.match(corsErr.message || '', /Could not reach the SmartRun server/i);
});

