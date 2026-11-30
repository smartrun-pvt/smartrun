import test from 'node:test';
import assert from 'node:assert/strict';
import type { UserProfile } from '../types.ts';
import {
  normalizeStablePhone,
  formatStableDisplayPhone,
  mergeStableUserProfile,
  shouldRunOneTimeProfileHeal
} from './profileStability.ts';

function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'user-123',
    name: 'Arjun Sen',
    phone: '9830011223',
    phoneVerified: true,
    email: 'arjun@example.com',
    emailVerified: true,
    photoURL: 'https://example.com/a.jpg',
    dob: '1995-05-10',
    walletBalance: 100,
    refundBalance: 50,
    cashbackBalance: 50,
    ...overrides,
  };
}

test('normalizeStablePhone and formatStableDisplayPhone collapse all Indian phone variants consistently', () => {
  assert.equal(normalizeStablePhone('+91 98300-11223'), '9830011223');
  assert.equal(normalizeStablePhone('919830011223'), '9830011223');
  assert.equal(normalizeStablePhone('09830011223'), '9830011223');
  assert.equal(formatStableDisplayPhone('9830011223'), '+91 9830011223');
  assert.equal(formatStableDisplayPhone('+919830011223'), '+91 9830011223');
  assert.equal(formatStableDisplayPhone(''), '');
});

test('mergeStableUserProfile preserves existing verified phone when partial auth metadata omits phone', () => {
  const prev = makeProfile({ phone: '9830011223', phoneVerified: true });
  const partialFromAuth = makeProfile({ phone: '', phoneVerified: false });

  const merged = mergeStableUserProfile(prev, partialFromAuth);
  assert.equal(merged.phone, '9830011223');
  assert.equal(merged.phoneVerified, true);
  assert.equal(merged, prev, 'Returns exact prev reference when effective profile is unchanged');
});

test('mergeStableUserProfile returns identical reference when phone arrives in +91 format matching prev', () => {
  const prev = makeProfile({ phone: '9830011223' });
  const fromCloud = makeProfile({ phone: '+91 9830011223' });

  const merged = mergeStableUserProfile(prev, fromCloud);
  assert.equal(merged, prev);
});

test('mergeStableUserProfile updates cleanly when user switches accounts or genuinely changes phone', () => {
  const prev = makeProfile({ id: 'user-1', phone: '9830011223' });
  const updatedPhone = mergeStableUserProfile(prev, { id: 'user-1', phone: '+91 9876543210' });
  assert.equal(updatedPhone.phone, '9876543210');
  assert.notEqual(updatedPhone, prev);

  const differentUser = mergeStableUserProfile(prev, { id: 'user-2', name: 'Riya', phone: '' });
  assert.equal(differentUser.id, 'user-2');
  assert.equal(differentUser.phone, '');
});

test('shouldRunOneTimeProfileHeal never triggers on clean non-admin profiles and runs at most once per corrupted user', () => {
  const healed = new Set<string>();

  assert.equal(
    shouldRunOneTimeProfileHeal({
      isUserAdmin: false,
      userId: 'u1',
      hadCorruptedAdminPhone: false,
      hadCorruptedAdminName: false,
      alreadyHealedUserIds: healed,
    }),
    false
  );

  assert.equal(
    shouldRunOneTimeProfileHeal({
      isUserAdmin: false,
      userId: 'u2',
      hadCorruptedAdminPhone: true,
      hadCorruptedAdminName: false,
      alreadyHealedUserIds: healed,
    }),
    true
  );

  healed.add('u2');
  assert.equal(
    shouldRunOneTimeProfileHeal({
      isUserAdmin: false,
      userId: 'u2',
      hadCorruptedAdminPhone: true,
      hadCorruptedAdminName: false,
      alreadyHealedUserIds: healed,
    }),
    false
  );
});
