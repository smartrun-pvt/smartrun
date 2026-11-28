-- ============================================================================
-- Runtime Data Persistence Migration
-- Moves welcomed_users, order_reviews, rider_assignments, and
-- delivered_emails_sent from ephemeral local JSON files into Supabase tables
-- so state survives Cloud Run deploys and is automatically backed up.
--
-- Security Model:
--   * Row Level Security (RLS) is ENABLED on all 4 tables with ZERO policies.
--   * All privileges are explicitly revoked from `anon` and `authenticated`.
--   * Only the backend server using SUPABASE_SERVICE_ROLE_KEY can read/write.
-- ============================================================================

-- 1. welcomed_users(email pk, created_at)
CREATE TABLE IF NOT EXISTS public.welcomed_users (
  email TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_welcomed_users_created_at
  ON public.welcomed_users (created_at DESC);

ALTER TABLE public.welcomed_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.welcomed_users FROM anon, authenticated;

-- 2. order_reviews (mirrors order_reviews.json: orderId -> { riderReview, productReview })
CREATE TABLE IF NOT EXISTS public.order_reviews (
  order_id TEXT PRIMARY KEY,
  rider_review JSONB,
  product_review JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_reviews_updated_at
  ON public.order_reviews (updated_at DESC);

ALTER TABLE public.order_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.order_reviews FROM anon, authenticated;

-- 3. rider_assignments (mirrors rider_assignments.json: orderId -> rider object)
CREATE TABLE IF NOT EXISTS public.rider_assignments (
  order_id TEXT PRIMARY KEY,
  rider_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  rating NUMERIC(3, 2) NOT NULL DEFAULT 4.9,
  total_deliveries INTEGER NOT NULL DEFAULT 168,
  vehicle_type TEXT NOT NULL DEFAULT 'Express Delivery Bike',
  vehicle_number TEXT NOT NULL DEFAULT 'WB 02 AR 4491',
  avatar_url TEXT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rider_assignments_assigned_at
  ON public.rider_assignments (assigned_at DESC);

ALTER TABLE public.rider_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rider_assignments FROM anon, authenticated;

-- 4. delivered_emails_sent (mirrors delivered_emails_sent.json deduplication keys + optional recipient email)
CREATE TABLE IF NOT EXISTS public.delivered_emails_sent (
  order_key TEXT PRIMARY KEY,
  order_id TEXT,
  short_code TEXT,
  recipient_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_delivered_emails_sent_order_id
  ON public.delivered_emails_sent (order_id);

CREATE INDEX IF NOT EXISTS idx_delivered_emails_sent_short_code
  ON public.delivered_emails_sent (short_code);

ALTER TABLE public.delivered_emails_sent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.delivered_emails_sent FROM anon, authenticated;
