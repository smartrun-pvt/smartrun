/**
 * Explicit allowlist of non-sensitive columns that the customer client is
 * permitted to query from `public.delivery_partners` under hardened RLS.
 *
 * Never select `email`, `current_lat`, `current_lng`, or `status` on the client.
 * Live rider GPS coordinates must come exclusively from GET /api/orders/:orderId/rider-location.
 */
export const DELIVERY_PARTNER_ALLOWED_COLUMNS = [
  'id',
  'name',
  'full_name',
  'phone',
  'phone_number',
  'vehicle_number',
  'vehicle_type',
  'rating',
  'avatar_url',
] as const;

export const DELIVERY_PARTNER_FORBIDDEN_COLUMNS = [
  'email',
  'current_lat',
  'current_lng',
  'status',
] as const;

export const DELIVERY_PARTNER_PUBLIC_COLUMNS =
  'id, name, full_name, phone, phone_number, vehicle_number, vehicle_type, rating, avatar_url' as const;
