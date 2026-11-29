import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deletePasskeyFromSupabaseTable,
  findPasskeyByCredentialIdInSupabaseTable,
  loadPasskeysFromSupabaseTable,
  upsertPasskeysInSupabaseTable,
} from './passkeyCloudStore.ts';
import type { StoredPasskeyRecord } from './passkeyHelper.ts';

function createFakeSupabasePasskeyClient(initialRows: Record<string, any>[] = [], opts?: { missingTable?: boolean }) {
  const rows = new Map<string, Record<string, any>>();
  for (const r of initialRows) {
    rows.set(r.credential_id, { ...r });
  }

  return {
    rows,
    from(table: string) {
      assert.equal(table, 'user_passkeys');
      return {
        select(_cols?: string) {
          return {
            in(col: string, values: string[]) {
              return {
                limit(_n: number) {
                  if (opts?.missingTable) {
                    return Promise.resolve({
                      data: null,
                      error: { code: 'PGRST205', message: "Could not find the table 'public.user_passkeys'" },
                    });
                  }
                  const valSet = new Set(values);
                  const matched = Array.from(rows.values()).filter((r) => valSet.has(r[col]));
                  return Promise.resolve({ data: matched, error: null });
                },
              };
            },
            eq(col: string, value: string) {
              return {
                maybeSingle() {
                  if (opts?.missingTable) {
                    return Promise.resolve({
                      data: null,
                      error: { code: '42P01', message: 'relation "public.user_passkeys" does not exist' },
                    });
                  }
                  const found = Array.from(rows.values()).find((r) => r[col] === value) || null;
                  return Promise.resolve({ data: found, error: null });
                },
              };
            },
          };
        },
        upsert(incoming: Record<string, any>[], _cfg?: any) {
          if (opts?.missingTable) {
            return Promise.resolve({
              error: { code: '42P01', message: 'relation "public.user_passkeys" does not exist' },
            });
          }
          for (const row of incoming) {
            rows.set(row.credential_id, { ...row });
          }
          return Promise.resolve({ error: null });
        },
        delete() {
          return {
            eq(col: string, value: string) {
              if (opts?.missingTable) {
                return Promise.resolve({
                  error: { code: '42P01', message: 'relation "public.user_passkeys" does not exist' },
                });
              }
              for (const [k, v] of rows.entries()) {
                if (v[col] === value) rows.delete(k);
              }
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
  };
}

test('passkeyCloudStore upserts, loads across linked user_id/email/phone, renames, and deletes', async () => {
  const sb = createFakeSupabasePasskeyClient();

  const phoneDeviceCred: StoredPasskeyRecord = {
    id: 'cred-android-1',
    publicKey: 'pk-android-1',
    userId: 'uid_9876543210',
    userPhone: '+919876543210',
    userName: 'Ananya',
    counter: 1,
    deviceName: 'Android App (Biometric Passkey)',
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
  };
  const laptopCred: StoredPasskeyRecord = {
    id: 'cred-laptop-2',
    publicKey: 'pk-laptop-2',
    userId: 'google-uuid-1',
    userEmail: 'ananya@example.com',
    userName: 'Ananya',
    counter: 2,
    deviceName: 'MacBook (Touch ID)',
    createdAt: '2026-11-29T08:00:00.000Z',
    updatedAt: '2026-11-29T08:00:00.000Z',
  };

  assert.equal(await upsertPasskeysInSupabaseTable(sb, true, [phoneDeviceCred, laptopCred]), true);

  // Switching to a brand-new 3rd device signed in with Google (email + linked phone) sees BOTH passkeys
  const loaded = await loadPasskeysFromSupabaseTable(sb, true, {
    userIds: ['google-uuid-1'],
    emails: ['ananya@example.com'],
    phones: ['9876543210'],
  });
  assert.ok(Array.isArray(loaded));
  assert.equal(loaded.length, 2);
  assert.deepEqual(
    loaded.map((c) => c.id),
    ['cred-laptop-2', 'cred-android-1']
  );

  // Renaming a passkey persists cleanly in the table
  assert.equal(
    await upsertPasskeysInSupabaseTable(sb, true, [
      { ...phoneDeviceCred, deviceName: 'My Pixel Phone', updatedAt: '2026-11-29T12:00:00.000Z' },
    ]),
    true
  );
  const foundById = await findPasskeyByCredentialIdInSupabaseTable(sb, true, 'cred-android-1');
  assert.equal(foundById?.deviceName, 'My Pixel Phone');

  // Deleting removes it completely from cloud storage
  assert.equal(await deletePasskeyFromSupabaseTable(sb, true, 'cred-android-1'), true);
  const afterDelete = await loadPasskeysFromSupabaseTable(sb, true, {
    userIds: ['google-uuid-1', 'uid_9876543210'],
    emails: ['ananya@example.com'],
    phones: ['9876543210'],
  });
  assert.equal(afterDelete?.length, 1);
  assert.equal(afterDelete?.[0].id, 'cred-laptop-2');
});

test('passkeyCloudStore gracefully returns null when service role is absent or table is not yet migrated', async () => {
  const sb = createFakeSupabasePasskeyClient([], { missingTable: true });
  assert.equal(await loadPasskeysFromSupabaseTable(sb, false, { userIds: ['u1'] }), null);
  assert.equal(await loadPasskeysFromSupabaseTable(sb, true, { userIds: ['u1'] }), null);
  assert.equal(await findPasskeyByCredentialIdInSupabaseTable(sb, true, 'cred-1'), null);
  assert.equal(await deletePasskeyFromSupabaseTable(sb, true, 'cred-1'), false);
});
