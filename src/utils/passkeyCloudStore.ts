import {
  mergePasskeyRecords,
  sanitizePasskeyRecordForStorage,
  type StoredPasskeyRecord,
} from './passkeyHelper';

export interface PasskeyLookupCriteria {
  userIds?: string[];
  emails?: string[];
  phones?: string[];
}

function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '').trim().toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('relation "public.user_passkeys" does not exist') ||
    msg.includes('relation "user_passkeys" does not exist')
  );
}

function normalizePhone10(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length >= 10) {
    const last10 = digits.slice(-10);
    if (/^[6-9]\d{9}$/.test(last10)) return last10;
  }
  return '';
}

function normalizePhoneVariants(phones: string[]): string[] {
  const variants = new Set<string>();
  for (const p of phones) {
    const clean10 = normalizePhone10(p);
    if (clean10) {
      variants.add(clean10);
      variants.add(`+91${clean10}`);
      variants.add(`91${clean10}`);
    }
  }
  return Array.from(variants);
}

export function mapPasskeyRowToRecord(row: Record<string, any> | null | undefined): StoredPasskeyRecord | null {
  if (!row || typeof row !== 'object') return null;
  return sanitizePasskeyRecordForStorage({
    id: row.credential_id || row.id,
    publicKey: row.public_key || row.publicKey,
    userId: row.user_id || row.userId,
    userName: row.user_name || row.userName || undefined,
    userEmail: row.user_email || row.userEmail || undefined,
    userPhone: row.user_phone || row.userPhone || undefined,
    counter: typeof row.counter === 'number' ? row.counter : Number(row.counter || 0),
    transports: Array.isArray(row.transports) ? row.transports : undefined,
    deviceName: row.device_name || row.deviceName || undefined,
    createdAt: row.created_at || row.createdAt,
    lastUsedAt: row.last_used_at || row.lastUsedAt || undefined,
    updatedAt: row.updated_at || row.updatedAt || undefined,
  });
}

export function mapPasskeyRecordToRow(record: StoredPasskeyRecord): Record<string, any> {
  const nowIso = new Date().toISOString();
  const cleanEmail = record.userEmail ? record.userEmail.trim().toLowerCase() : null;
  const cleanPhone10 = normalizePhone10(record.userPhone);
  return {
    credential_id: record.id,
    user_id: record.userId,
    user_email: cleanEmail && cleanEmail.includes('@') ? cleanEmail : null,
    user_phone: cleanPhone10 ? `+91${cleanPhone10}` : record.userPhone || null,
    user_name: record.userName || null,
    public_key: record.publicKey,
    counter: Math.max(0, Math.floor(Number(record.counter) || 0)),
    transports: Array.isArray(record.transports) && record.transports.length > 0 ? record.transports : ['internal'],
    device_name: record.deviceName || 'Saved Passkey',
    created_at: record.createdAt || nowIso,
    last_used_at: record.lastUsedAt || null,
    updated_at: record.updatedAt || nowIso,
  };
}

/**
 * Loads passkeys for the given verified owner criteria from Supabase `public.user_passkeys`.
 * Returns `null` when the service-role client or table is unavailable, or a deduplicated array
 * (which may be empty `[]`) when the table was queried successfully.
 */
export async function loadPasskeysFromSupabaseTable(
  sb: any,
  hasServiceRole: boolean,
  criteria: PasskeyLookupCriteria
): Promise<StoredPasskeyRecord[] | null> {
  if (!sb || !hasServiceRole) return null;

  const userIds = Array.from(new Set((criteria.userIds || []).map((id) => String(id || '').trim()).filter(Boolean)));
  const emails = Array.from(
    new Set(
      (criteria.emails || [])
        .map((e) => String(e || '').trim().toLowerCase())
        .filter((e) => e.includes('@') && !e.includes('@girirajpower.internal'))
    )
  );
  const phoneVariants = normalizePhoneVariants(criteria.phones || []);

  if (userIds.length === 0 && emails.length === 0 && phoneVariants.length === 0) {
    return [];
  }

  const queries: Array<Promise<{ data: any[] | null; error: any }>> = [];
  if (userIds.length > 0) {
    queries.push(sb.from('user_passkeys').select('*').in('user_id', userIds).limit(50));
  }
  if (emails.length > 0) {
    queries.push(sb.from('user_passkeys').select('*').in('user_email', emails).limit(50));
  }
  if (phoneVariants.length > 0) {
    queries.push(sb.from('user_passkeys').select('*').in('user_phone', phoneVariants).limit(50));
  }

  let succeededCount = 0;
  const collected: StoredPasskeyRecord[] = [];
  try {
    const results = await Promise.all(queries);
    for (const res of results) {
      if (res?.error) {
        if (isMissingTableError(res.error)) {
          return null;
        }
        continue;
      }
      succeededCount += 1;
      if (Array.isArray(res?.data)) {
        for (const row of res.data) {
          const mapped = mapPasskeyRowToRecord(row);
          if (mapped) collected.push(mapped);
        }
      }
    }
  } catch {
    return null;
  }

  if (succeededCount === 0) return null;
  return mergePasskeyRecords(collected);
}

/**
 * Loads a single passkey by credential ID for WebAuthn login verification across stateless containers.
 */
export async function findPasskeyByCredentialIdInSupabaseTable(
  sb: any,
  hasServiceRole: boolean,
  credentialId: string
): Promise<StoredPasskeyRecord | null> {
  if (!sb || !hasServiceRole) return null;
  const cleanId = String(credentialId || '').trim();
  if (!cleanId) return null;

  try {
    const { data, error } = await sb
      .from('user_passkeys')
      .select('*')
      .eq('credential_id', cleanId)
      .maybeSingle();
    if (error) {
      if (!isMissingTableError(error)) {
        console.warn('[Passkeys] Supabase table lookup warning:', error.message || error);
      }
      return null;
    }
    return mapPasskeyRowToRecord(data);
  } catch {
    return null;
  }
}

/**
 * Upserts one or more passkey records into `public.user_passkeys`.
 */
export async function upsertPasskeysInSupabaseTable(
  sb: any,
  hasServiceRole: boolean,
  records: StoredPasskeyRecord[]
): Promise<boolean> {
  if (!sb || !hasServiceRole) return false;
  const clean = mergePasskeyRecords(records);
  if (clean.length === 0) return true;

  try {
    const rows = clean.map(mapPasskeyRecordToRow);
    const { error } = await sb
      .from('user_passkeys')
      .upsert(rows, { onConflict: 'credential_id' });
    if (error) {
      if (!isMissingTableError(error)) {
        console.warn('[Passkeys] Supabase table upsert warning:', error.message || error);
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Deletes a passkey row from `public.user_passkeys` by credential ID.
 */
export async function deletePasskeyFromSupabaseTable(
  sb: any,
  hasServiceRole: boolean,
  credentialId: string
): Promise<boolean> {
  if (!sb || !hasServiceRole) return false;
  const cleanId = String(credentialId || '').trim();
  if (!cleanId) return false;

  try {
    const { error } = await sb
      .from('user_passkeys')
      .delete()
      .eq('credential_id', cleanId);
    if (error) {
      if (!isMissingTableError(error)) {
        console.warn('[Passkeys] Supabase table delete warning:', error.message || error);
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
