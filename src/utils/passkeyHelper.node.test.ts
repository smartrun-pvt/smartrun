import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PASSKEY_NAME_LENGTH,
  buildFirestoreEmailIndexKey,
  extractLinkedUserIdFromIndexDoc,
  extractUserMetadataPasskeys,
  filterPasskeysForOwner,
  formatPasskeyError,
  getEmailIndexLookupKeys,
  mergeAuthoritativePasskeySources,
  mergePasskeyRecords,
  normalizeAndroidCredentialOptions,
  normalizePasskeyCredentialResponse,
  resolvePasskeyPersistTargetIds,
  sanitizePasskeyDeviceName,
  sanitizePasskeyRecordForStorage,
  shouldRetryPasskeyWithFallbackToken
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

test('extractLinkedUserIdFromIndexDoc reads snake_case user_id (Firestore syncUserToFirebase format) as well as uid/userId', () => {
  assert.equal(
    extractLinkedUserIdFromIndexDoc({
      user_id: '761f7ffb-3354-4c36-adfa-61a8578561fa',
      email: 'user@example.com'
    }),
    '761f7ffb-3354-4c36-adfa-61a8578561fa'
  );
  assert.equal(
    extractLinkedUserIdFromIndexDoc({ uid: 'd58bb432-2e53-4e58-8d8c-488962b8fc61' }),
    'd58bb432-2e53-4e58-8d8c-488962b8fc61'
  );
  assert.equal(
    extractLinkedUserIdFromIndexDoc({ userId: 'uid_9798881368' }),
    'uid_9798881368'
  );
  assert.equal(extractLinkedUserIdFromIndexDoc(null), '');
  assert.equal(extractLinkedUserIdFromIndexDoc({ user_id: '   ' }), '');
});

test('buildFirestoreEmailIndexKey and getEmailIndexLookupKeys match syncUserToFirebase and preserve legacy keys for hyphenated emails', () => {
  assert.equal(buildFirestoreEmailIndexKey('MDHassan1738@Gmail.com'), 'mdhassan1738_gmail_com');
  assert.deepEqual(getEmailIndexLookupKeys('mdhassan1738@gmail.com'), ['mdhassan1738_gmail_com']);
  assert.deepEqual(getEmailIndexLookupKeys('dev-user_1@smartrun.in'), [
    'dev-user_1_smartrun_in',
    'dev_user_1_smartrun_in'
  ]);
  assert.deepEqual(getEmailIndexLookupKeys('invalid'), []);
});

test('extractUserMetadataPasskeys surfaces verified Supabase user_metadata passkeys without requiring service role key', () => {
  const creds = extractUserMetadataPasskeys({
    id: '761f7ffb-3354-4c36-adfa-61a8578561fa',
    user_metadata: {
      passkeys: [
        {
          id: 'cred-meta-1',
          publicKey: 'pk-meta-1',
          userId: '761f7ffb-3354-4c36-adfa-61a8578561fa',
          counter: 1,
          deviceName: 'Pixel 9 Pro',
          createdAt: '2026-11-29T10:00:00.000Z'
        },
        { id: 'malformed-missing-pk' }
      ]
    }
  });
  assert.equal(creds.length, 1);
  assert.equal(creds[0].id, 'cred-meta-1');
  assert.equal(creds[0].deviceName, 'Pixel 9 Pro');
  assert.deepEqual(extractUserMetadataPasskeys(null), []);
});

test('shouldRetryPasskeyWithFallbackToken retries on both 401 and 403 when a fallback token is present', () => {
  assert.equal(shouldRetryPasskeyWithFallbackToken(401, true), true);
  assert.equal(shouldRetryPasskeyWithFallbackToken(403, true), true);
  assert.equal(shouldRetryPasskeyWithFallbackToken(401, false), false);
  assert.equal(shouldRetryPasskeyWithFallbackToken(403, false), false);
  assert.equal(shouldRetryPasskeyWithFallbackToken(200, true), false);
  assert.equal(shouldRetryPasskeyWithFallbackToken(500, true), false);
});

test('mergePasskeyRecords preserves newer renamed deviceName based on updatedAt even if an older cache is merged later', () => {
  const renamed = {
    id: 'cred-rename-1',
    publicKey: 'pk-1',
    userId: 'user-1',
    counter: 2,
    deviceName: 'My Work MacBook',
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-29T12:00:00.000Z',
  };
  const staleCache = {
    id: 'cred-rename-1',
    publicKey: 'pk-1',
    userId: 'user-1',
    counter: 1,
    deviceName: 'MacBook (Touch ID)',
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
  };

  const merged = mergePasskeyRecords([renamed], [staleCache]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].deviceName, 'My Work MacBook');
  assert.equal(merged[0].counter, 2);
});

test('mergeAuthoritativePasskeySources blocks stale JWT/local resurrection after delete and falls back when cloud is offline', () => {
  const staleJwtCred = {
    id: 'cred-deleted',
    publicKey: 'pk-del',
    userId: 'user-1',
    counter: 1,
    deviceName: 'Old Phone',
    createdAt: '2026-11-28T10:00:00.000Z',
  };

  // Authoritative cloud table returned [] after deletion -> stale JWT and stale container disk must NOT resurrect it
  const afterDelete = mergeAuthoritativePasskeySources({
    tableCreds: [],
    firestoreCreds: [],
    adminMetaCreds: null,
    jwtMetaCreds: [staleJwtCred],
    localCreds: [staleJwtCred],
  });
  assert.deepEqual(afterDelete, []);

  // When NO authoritative cloud store answered (all null), gracefully fall back to JWT + local cache
  const fallback = mergeAuthoritativePasskeySources({
    tableCreds: null,
    firestoreCreds: null,
    adminMetaCreds: null,
    jwtMetaCreds: [staleJwtCred],
    localCreds: [],
  });
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].id, 'cred-deleted');
});

test('filterPasskeysForOwner matches linked userId, verified email, and verified 10-digit phone while excluding other users', () => {
  const records = [
    { id: 'c1', publicKey: 'p1', userId: 'uid_9876543210', userPhone: '+919876543210', counter: 0, createdAt: '2026-11-28T01:00:00Z' },
    { id: 'c2', publicKey: 'p2', userId: 'other-phone-uuid', userEmail: 'owner@smartrun.in', counter: 0, createdAt: '2026-11-28T02:00:00Z' },
    { id: 'c3', publicKey: 'p3', userId: 'stranger-uuid', userEmail: 'stranger@example.com', userPhone: '+919000000000', counter: 0, createdAt: '2026-11-28T03:00:00Z' },
  ];

  const owned = filterPasskeysForOwner(records, {
    allowedUserIds: ['google-uuid-1'],
    verifiedEmails: ['owner@smartrun.in'],
    verifiedPhones: ['9876543210'],
  });

  assert.deepEqual(
    owned.map((c) => c.id),
    ['c2', 'c1']
  );
});

test('resolvePasskeyPersistTargetIds deduplicates linked actor IDs and preserves original credential owner ID', () => {
  const targets = resolvePasskeyPersistTargetIds({
    allowedUserIds: ['google-uuid-1', 'uid_9876543210', '  '],
    supabaseAuthUserId: 'google-uuid-1',
    credentialUserId: 'legacy-phone-uuid'
  });
  assert.deepEqual(targets, ['google-uuid-1', 'uid_9876543210', 'legacy-phone-uuid']);

  assert.deepEqual(resolvePasskeyPersistTargetIds({}), []);
});

test('normalizePasskeyCredentialResponse normalizes missing rawId, base64 padding, and empty/null userHandle from Android Credential Manager', () => {
  const normalized = normalizePasskeyCredentialResponse({
    id: 'Ab+Cd/Ef==',
    response: {
      clientDataJSON: 'eyJ0eXBlIjoid2ViYXV0aG4uZ2V0In0==',
      authenticatorData: 'SZYN+5Yg/0==',
      signature: 'MEUCIQ==',
      userHandle: null,
    },
  } as any);

  assert.equal(normalized.id, 'Ab-Cd_Ef');
  assert.equal(normalized.rawId, 'Ab-Cd_Ef');
  assert.equal(normalized.type, 'public-key');
  assert.deepEqual(normalized.clientExtensionResults, {});
  assert.equal(normalized.response.clientDataJSON, 'eyJ0eXBlIjoid2ViYXV0aG4uZ2V0In0');
  assert.equal(normalized.response.authenticatorData, 'SZYN-5Yg_0');
  assert.equal(normalized.response.signature, 'MEUCIQ');
  assert.equal('userHandle' in normalized.response, false);
});

test('normalizePasskeyCredentialResponse preserves valid base64url userHandle without padding', () => {
  const normalized = normalizePasskeyCredentialResponse({
    id: 'cred_123',
    rawId: 'cred_123==',
    type: 'public-key',
    response: {
      clientDataJSON: 'abc',
      authenticatorData: 'def',
      signature: 'ghi',
      userHandle: 'dWlkXzk4NzY1NDMyMTA=',
    },
  });

  assert.equal(normalized.id, 'cred_123');
  assert.equal(normalized.rawId, 'cred_123');
  assert.equal(normalized.response.userHandle, 'dWlkXzk4NzY1NDMyMTA');
});

test('formatPasskeyError surfaces explicit message for NETWORK_TIMEOUT instead of silent cancel', () => {
  const err = Object.assign(new Error('Passkey server request timed out.'), {
    name: 'TimeoutError',
    code: 'NETWORK_TIMEOUT',
  });
  const res = formatPasskeyError(err, { isNativeApp: true, mode: 'login', elapsedMs: 18000 });
  assert.equal(res.isCancelled, false);
  assert.ok(res.message && res.message.toLowerCase().includes('timed out'));
});




