-- Dedicated cloud table for WebAuthn / FIDO2 Passkeys (cross-device & Cloud Run stateless persistence)
-- RLS enabled with zero public policies: strictly accessible via the backend service-role client.

CREATE TABLE IF NOT EXISTS public.user_passkeys (
  credential_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  user_email TEXT,
  user_phone TEXT,
  user_name TEXT,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports JSONB NOT NULL DEFAULT '["internal"]'::jsonb,
  device_name TEXT NOT NULL DEFAULT 'Saved Passkey',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_passkeys_user_id ON public.user_passkeys (user_id);
CREATE INDEX IF NOT EXISTS idx_user_passkeys_user_email ON public.user_passkeys (lower(user_email)) WHERE user_email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_passkeys_user_phone ON public.user_passkeys (user_phone) WHERE user_phone IS NOT NULL;

ALTER TABLE public.user_passkeys ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_passkeys FROM anon, authenticated;
