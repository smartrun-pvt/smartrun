import fs from "node:fs";
import path from "node:path";

export interface RiderAssignmentRecord {
  id: string;
  name: string;
  phone: string | null;
  rating: number | null;
  totalDeliveries: number | null;
  vehicleType: string | null;
  vehicle_type: string | null;
  vehicleNumber: string | null;
  vehicle_number: string | null;
  avatarUrl: string | null;
  avatar_url: string | null;
  assignedAt: string;
}

export interface RiderReviewRecord {
  rating: number;
  comment: string;
  tags: string[];
  riderName: string;
  userId: string | null;
  createdAt: string;
}

export interface ProductReviewRecord {
  rating: number;
  comment: string;
  tags: string[];
  userId: string | null;
  userName: string;
  createdAt: string;
}

export interface OrderReviewBundle {
  orderId: string;
  riderReview: RiderReviewRecord | null;
  productReview: ProductReviewRecord | null;
}

export interface LegacyImportReport {
  ran: boolean;
  usedSupabase: boolean;
  imported: {
    welcomed_users: number;
    order_reviews: number;
    rider_assignments: number;
    delivered_emails_sent: number;
  };
  skippedFiles: string[];
  errors: string[];
}

export interface SupabaseRuntimeStoreDeps {
  getSupabase: () => any;
  hasServiceRoleKey: () => boolean;
  getShortOrderCode: (orderId: string) => string;
  dataDir: string;
}

const UPSERT_CHUNK_SIZE = 200;

function normalizeEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const clean = email.trim().toLowerCase();
  if (!clean || !clean.includes("@")) return null;
  if (clean.includes("@girirajpower.internal")) return null;
  return clean;
}

function normalizeIsoTimestamp(value: unknown, fallbackIso = new Date().toISOString()): string {
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return fallbackIso;
}

export function normalizeRiderAssignment(
  orderId: string,
  raw: Record<string, any>
): RiderAssignmentRecord {
  const rawVehicleType = raw.vehicleType ?? raw.vehicle_type;
  const vehicleType =
    typeof rawVehicleType === "string" && rawVehicleType.trim() ? rawVehicleType.trim() : null;
  const rawVehicleNumber = raw.vehicleNumber ?? raw.vehicle_number ?? raw.vehicle_no;
  const vehicleNumber =
    typeof rawVehicleNumber === "string" && rawVehicleNumber.trim()
      ? rawVehicleNumber.trim()
      : null;
  const avatarUrl =
    raw.avatarUrl !== undefined
      ? raw.avatarUrl || null
      : raw.avatar_url !== undefined
        ? raw.avatar_url || null
        : null;
  const rawPhone = raw.phone ?? raw.phone_number ?? raw.mobile;
  const phone = typeof rawPhone === "string" && rawPhone.trim() ? rawPhone.trim() : null;
  const hasRating = raw.rating !== undefined && raw.rating !== null && raw.rating !== "";
  const parsedRating = hasRating ? Number(raw.rating) : NaN;
  const rawTotal = raw.totalDeliveries ?? raw.total_deliveries ?? raw.total_completed;
  const hasTotal = rawTotal !== undefined && rawTotal !== null && rawTotal !== "";
  const parsedTotal = hasTotal ? Number(rawTotal) : NaN;

  return {
    id: String(raw.id || raw.rider_id || `rider_${String(orderId).slice(-4)}`).trim(),
    name: String(raw.name || raw.full_name || "").trim(),
    phone,
    rating: Number.isFinite(parsedRating)
      ? Math.min(5, Math.max(0, Math.round(parsedRating * 100) / 100))
      : null,
    totalDeliveries: Number.isFinite(parsedTotal) ? Math.max(0, Math.round(parsedTotal)) : null,
    vehicleType,
    vehicle_type: vehicleType,
    vehicleNumber,
    vehicle_number: vehicleNumber,
    avatarUrl: avatarUrl ? String(avatarUrl) : null,
    avatar_url: avatarUrl ? String(avatarUrl) : null,
    assignedAt: normalizeIsoTimestamp(raw.assignedAt || raw.assigned_at),
  };
}

export function riderAssignmentToDbRow(orderId: string, rider: RiderAssignmentRecord) {
  const nowIso = new Date().toISOString();
  return {
    order_id: String(orderId).trim(),
    rider_id: rider.id,
    name: rider.name,
    phone: rider.phone ?? null,
    rating: rider.rating ?? null,
    total_deliveries: rider.totalDeliveries ?? null,
    vehicle_type: rider.vehicleType ?? rider.vehicle_type ?? null,
    vehicle_number: rider.vehicleNumber ?? rider.vehicle_number ?? null,
    avatar_url: rider.avatarUrl ?? rider.avatar_url ?? null,
    assigned_at: normalizeIsoTimestamp(rider.assignedAt, nowIso),
    updated_at: nowIso,
  };
}

export function riderAssignmentFromDbRow(row: Record<string, any>): RiderAssignmentRecord | null {
  if (!row || !row.name) return null;
  return normalizeRiderAssignment(String(row.order_id || ""), {
    id: row.rider_id || row.id,
    name: row.name,
    phone: row.phone,
    rating: row.rating,
    totalDeliveries: row.total_deliveries,
    vehicleType: row.vehicle_type,
    vehicleNumber: row.vehicle_number,
    avatarUrl: row.avatar_url,
    assignedAt: row.assigned_at,
  });
}

function buildDeliveredEmailKeys(
  orderId: string,
  getShortOrderCode: (id: string) => string
): { rawId: string; shortCode: string; keys: string[] } {
  const rawId = String(orderId || "").trim();
  const shortCode = rawId ? String(getShortOrderCode(rawId) || "").trim() : "";
  const keySet = new Set<string>();
  if (rawId) keySet.add(rawId);
  if (shortCode) {
    keySet.add(shortCode);
    keySet.add(`#${shortCode}`);
  }
  return { rawId, shortCode, keys: Array.from(keySet) };
}

function readJsonFileIfPresent(filePath: string): { exists: boolean; data: unknown; error?: string } {
  try {
    if (!fs.existsSync(filePath)) {
      return { exists: false, data: null };
    }
    const raw = fs.readFileSync(filePath, "utf-8");
    if (!raw.trim()) {
      return { exists: true, data: null };
    }
    return { exists: true, data: JSON.parse(raw) };
  } catch (err: any) {
    return { exists: true, data: null, error: err?.message || String(err) };
  }
}

async function upsertInChunks(
  sb: any,
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string
): Promise<{ count: number; error?: string }> {
  if (!rows.length) return { count: 0 };
  let inserted = 0;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK_SIZE);
    try {
      const { error } = await sb
        .from(table)
        .upsert(chunk, { onConflict, ignoreDuplicates: true });
      if (error) {
        return { count: inserted, error: `${table}: ${error.message || String(error)}` };
      }
      inserted += chunk.length;
    } catch (err: any) {
      return { count: inserted, error: `${table}: ${err?.message || String(err)}` };
    }
  }
  return { count: inserted };
}

/**
 * Service-role Supabase store for welcomed_users, order_reviews, rider_assignments,
 * and delivered_emails_sent, with an idempotent one-time legacy JSON importer and
 * safe in-memory fallback when SUPABASE_SERVICE_ROLE_KEY is absent in local dev.
 */
export function createSupabaseRuntimeStore(deps: SupabaseRuntimeStoreDeps) {
  // In-process cache/fallback so local dev without SUPABASE_SERVICE_ROLE_KEY never crashes
  const memWelcomedUsers = new Set<string>();
  const memDeliveredEmails = new Set<string>();
  const memRiderAssignments = new Map<string, RiderAssignmentRecord>();
  const memOrderReviews = new Map<string, OrderReviewBundle>();

  let importPromise: Promise<LegacyImportReport> | null = null;

  function getServiceRoleClient(): any | null {
    if (!deps.hasServiceRoleKey()) return null;
    const sb = deps.getSupabase();
    return sb || null;
  }

  async function isUserWelcomed(email: string): Promise<boolean> {
    if (!email || !email.includes("@")) return true;
    const clean = email.trim().toLowerCase();
    if (clean.includes("@girirajpower.internal")) return true;
    if (memWelcomedUsers.has(clean)) return true;

    const sb = getServiceRoleClient();
    if (sb) {
      try {
        const { data, error } = await sb
          .from("welcomed_users")
          .select("email")
          .eq("email", clean)
          .maybeSingle();
        if (!error && data?.email) {
          memWelcomedUsers.add(clean);
          return true;
        }
      } catch {
        // Fall back to in-process set
      }
    }
    return false;
  }

  async function recordWelcomedUser(email: string): Promise<void> {
    const clean = normalizeEmail(email);
    if (!clean) return;
    memWelcomedUsers.add(clean);

    const sb = getServiceRoleClient();
    if (sb) {
      try {
        await sb
          .from("welcomed_users")
          .upsert({ email: clean }, { onConflict: "email", ignoreDuplicates: true });
      } catch {
        // Keep in-process cache updated without breaking caller
      }
    }
  }

  async function isDeliveredEmailSent(orderId: string): Promise<boolean> {
    if (!orderId) return false;
    const { keys } = buildDeliveredEmailKeys(orderId, deps.getShortOrderCode);
    if (keys.length === 0) return false;
    if (keys.some((k) => memDeliveredEmails.has(k))) return true;

    const sb = getServiceRoleClient();
    if (sb) {
      try {
        const { data, error } = await sb
          .from("delivered_emails_sent")
          .select("order_key")
          .in("order_key", keys)
          .limit(1);
        if (!error && Array.isArray(data) && data.length > 0) {
          for (const k of keys) memDeliveredEmails.add(k);
          return true;
        }
      } catch {
        // Fall back to in-process set
      }
    }
    return false;
  }

  async function recordDeliveredEmailSent(orderId: string, recipientEmail?: string): Promise<void> {
    if (!orderId) return;
    const { rawId, shortCode, keys } = buildDeliveredEmailKeys(orderId, deps.getShortOrderCode);
    if (keys.length === 0) return;

    for (const k of keys) memDeliveredEmails.add(k);

    const sb = getServiceRoleClient();
    if (sb) {
      const cleanRecipient =
        typeof recipientEmail === "string" && recipientEmail.trim()
          ? recipientEmail.trim().toLowerCase()
          : null;
      const rows = keys.map((orderKey) => ({
        order_key: orderKey,
        order_id: rawId,
        short_code: shortCode || null,
        recipient_email: cleanRecipient,
      }));
      try {
        await sb.from("delivered_emails_sent").upsert(rows, { onConflict: "order_key" });
      } catch {
        // Never crash email endpoint on telemetry/dedup write error
      }
    }
  }

  async function getRiderAssignment(orderId: string): Promise<RiderAssignmentRecord | null> {
    const cleanOrderId = String(orderId || "").trim();
    if (!cleanOrderId) return null;

    const sb = getServiceRoleClient();
    if (sb) {
      try {
        const { data, error } = await sb
          .from("rider_assignments")
          .select("*")
          .eq("order_id", cleanOrderId)
          .maybeSingle();
        if (!error && data) {
          const mapped = riderAssignmentFromDbRow(data);
          if (mapped) {
            memRiderAssignments.set(cleanOrderId, mapped);
            return mapped;
          }
        }
      } catch {
        // Fall back to in-process cache
      }
    }

    return memRiderAssignments.get(cleanOrderId) || null;
  }

  async function upsertRiderAssignment(
    orderId: string,
    riderInput: Record<string, any>
  ): Promise<RiderAssignmentRecord> {
    const cleanOrderId = String(orderId || "").trim();
    const normalized = normalizeRiderAssignment(cleanOrderId, riderInput);
    memRiderAssignments.set(cleanOrderId, normalized);

    const sb = getServiceRoleClient();
    if (sb) {
      try {
        const row = riderAssignmentToDbRow(cleanOrderId, normalized);
        await sb.from("rider_assignments").upsert(row, { onConflict: "order_id" });
      } catch {
        // Preserve in-process cache without failing response
      }
    }
    return normalized;
  }

  async function getOrderReviews(orderId: string): Promise<OrderReviewBundle> {
    const cleanOrderId = String(orderId || "").trim();
    const empty: OrderReviewBundle = {
      orderId: cleanOrderId,
      riderReview: null,
      productReview: null,
    };
    if (!cleanOrderId) return empty;

    const sb = getServiceRoleClient();
    if (sb) {
      try {
        const { data, error } = await sb
          .from("order_reviews")
          .select("order_id, rider_review, product_review")
          .eq("order_id", cleanOrderId)
          .maybeSingle();
        if (!error && data) {
          const bundle: OrderReviewBundle = {
            orderId: cleanOrderId,
            riderReview: (data.rider_review as RiderReviewRecord) || null,
            productReview: (data.product_review as ProductReviewRecord) || null,
          };
          memOrderReviews.set(cleanOrderId, bundle);
          return bundle;
        }
      } catch {
        // Fall back to in-process cache
      }
    }

    return memOrderReviews.get(cleanOrderId) || empty;
  }

  async function upsertRiderReview(
    orderId: string,
    riderReview: RiderReviewRecord
  ): Promise<RiderReviewRecord> {
    const cleanOrderId = String(orderId || "").trim();
    const existing = await getOrderReviews(cleanOrderId);
    const merged: OrderReviewBundle = {
      orderId: cleanOrderId,
      riderReview,
      productReview: existing.productReview || null,
    };
    memOrderReviews.set(cleanOrderId, merged);

    const sb = getServiceRoleClient();
    if (sb) {
      try {
        await sb.from("order_reviews").upsert(
          {
            order_id: cleanOrderId,
            rider_review: merged.riderReview,
            product_review: merged.productReview,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "order_id" }
        );
      } catch {
        // Keep in-process cache without breaking caller
      }
    }
    return riderReview;
  }

  async function upsertProductReview(
    orderId: string,
    productReview: ProductReviewRecord
  ): Promise<ProductReviewRecord> {
    const cleanOrderId = String(orderId || "").trim();
    const existing = await getOrderReviews(cleanOrderId);
    const merged: OrderReviewBundle = {
      orderId: cleanOrderId,
      riderReview: existing.riderReview || null,
      productReview,
    };
    memOrderReviews.set(cleanOrderId, merged);

    const sb = getServiceRoleClient();
    if (sb) {
      try {
        await sb.from("order_reviews").upsert(
          {
            order_id: cleanOrderId,
            rider_review: merged.riderReview,
            product_review: merged.productReview,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "order_id" }
        );
      } catch {
        // Keep in-process cache without breaking caller
      }
    }
    return productReview;
  }

  /**
   * One-time legacy JSON file importer:
   * Reads old data/*.json files if present on disk and upserts them into Supabase
   * via the service-role client (and hydrates local memory fallback). Runs once per process.
   */
  function importLegacyRuntimeFilesOnce(): Promise<LegacyImportReport> {
    if (importPromise) return importPromise;

    importPromise = (async (): Promise<LegacyImportReport> => {
      const sb = getServiceRoleClient();
      const report: LegacyImportReport = {
        ran: true,
        usedSupabase: Boolean(sb),
        imported: {
          welcomed_users: 0,
          order_reviews: 0,
          rider_assignments: 0,
          delivered_emails_sent: 0,
        },
        skippedFiles: [],
        errors: [],
      };

      // 1. welcomed_users.json -> welcomed_users
      const welcomedPath = path.join(deps.dataDir, "welcomed_users.json");
      const welcomedRead = readJsonFileIfPresent(welcomedPath);
      if (!welcomedRead.exists) {
        report.skippedFiles.push("welcomed_users.json");
      } else if (welcomedRead.error) {
        report.errors.push(`welcomed_users.json: ${welcomedRead.error}`);
      } else if (Array.isArray(welcomedRead.data)) {
        const uniqueEmails = new Set<string>();
        for (const item of welcomedRead.data) {
          const clean = normalizeEmail(item);
          if (clean) {
            uniqueEmails.add(clean);
            memWelcomedUsers.add(clean);
          }
        }
        const rows = Array.from(uniqueEmails).map((email) => ({ email }));
        if (sb && rows.length > 0) {
          const res = await upsertInChunks(sb, "welcomed_users", rows, "email");
          report.imported.welcomed_users = res.count;
          if (res.error) report.errors.push(res.error);
        } else {
          report.imported.welcomed_users = rows.length;
        }
      }

      // 2. delivered_emails_sent.json -> delivered_emails_sent
      const deliveredPath = path.join(deps.dataDir, "delivered_emails_sent.json");
      const deliveredRead = readJsonFileIfPresent(deliveredPath);
      if (!deliveredRead.exists) {
        report.skippedFiles.push("delivered_emails_sent.json");
      } else if (deliveredRead.error) {
        report.errors.push(`delivered_emails_sent.json: ${deliveredRead.error}`);
      } else if (Array.isArray(deliveredRead.data)) {
        const rowMap = new Map<string, Record<string, unknown>>();
        for (const item of deliveredRead.data) {
          const rawKey = typeof item === "string" ? item.trim() : "";
          if (!rawKey) continue;
          const shortCode = String(deps.getShortOrderCode(rawKey) || "").trim() || null;
          memDeliveredEmails.add(rawKey);
          rowMap.set(rawKey, {
            order_key: rawKey,
            order_id: rawKey.replace(/^#/, ""),
            short_code: shortCode,
            recipient_email: null,
          });
        }
        const rows = Array.from(rowMap.values());
        if (sb && rows.length > 0) {
          const res = await upsertInChunks(sb, "delivered_emails_sent", rows, "order_key");
          report.imported.delivered_emails_sent = res.count;
          if (res.error) report.errors.push(res.error);
        } else {
          report.imported.delivered_emails_sent = rows.length;
        }
      }

      // 3. rider_assignments.json -> rider_assignments
      const riderPath = path.join(deps.dataDir, "rider_assignments.json");
      const riderRead = readJsonFileIfPresent(riderPath);
      if (!riderRead.exists) {
        report.skippedFiles.push("rider_assignments.json");
      } else if (riderRead.error) {
        report.errors.push(`rider_assignments.json: ${riderRead.error}`);
      } else if (riderRead.data && typeof riderRead.data === "object" && !Array.isArray(riderRead.data)) {
        const rows: Record<string, unknown>[] = [];
        for (const [orderId, rawRider] of Object.entries(riderRead.data as Record<string, any>)) {
          const cleanOrderId = String(orderId || "").trim();
          if (!cleanOrderId || !rawRider || typeof rawRider !== "object") continue;
          const normalized = normalizeRiderAssignment(cleanOrderId, rawRider);
          memRiderAssignments.set(cleanOrderId, normalized);
          rows.push(riderAssignmentToDbRow(cleanOrderId, normalized));
        }
        if (sb && rows.length > 0) {
          const res = await upsertInChunks(sb, "rider_assignments", rows, "order_id");
          report.imported.rider_assignments = res.count;
          if (res.error) report.errors.push(res.error);
        } else {
          report.imported.rider_assignments = rows.length;
        }
      }

      // 4. order_reviews.json -> order_reviews
      const reviewsPath = path.join(deps.dataDir, "order_reviews.json");
      const reviewsRead = readJsonFileIfPresent(reviewsPath);
      if (!reviewsRead.exists) {
        report.skippedFiles.push("order_reviews.json");
      } else if (reviewsRead.error) {
        report.errors.push(`order_reviews.json: ${reviewsRead.error}`);
      } else if (reviewsRead.data && typeof reviewsRead.data === "object" && !Array.isArray(reviewsRead.data)) {
        const rows: Record<string, unknown>[] = [];
        const nowIso = new Date().toISOString();
        for (const [orderId, rawBundle] of Object.entries(reviewsRead.data as Record<string, any>)) {
          const cleanOrderId = String(orderId || "").trim();
          if (!cleanOrderId || !rawBundle || typeof rawBundle !== "object") continue;
          const bundle: OrderReviewBundle = {
            orderId: cleanOrderId,
            riderReview: rawBundle.riderReview || rawBundle.rider_review || null,
            productReview: rawBundle.productReview || rawBundle.product_review || null,
          };
          if (!bundle.riderReview && !bundle.productReview) continue;
          memOrderReviews.set(cleanOrderId, bundle);
          rows.push({
            order_id: cleanOrderId,
            rider_review: bundle.riderReview,
            product_review: bundle.productReview,
            updated_at: nowIso,
          });
        }
        if (sb && rows.length > 0) {
          const res = await upsertInChunks(sb, "order_reviews", rows, "order_id");
          report.imported.order_reviews = res.count;
          if (res.error) report.errors.push(res.error);
        } else {
          report.imported.order_reviews = rows.length;
        }
      }

      return report;
    })();

    return importPromise;
  }

  return {
    isUserWelcomed,
    recordWelcomedUser,
    isDeliveredEmailSent,
    recordDeliveredEmailSent,
    getRiderAssignment,
    upsertRiderAssignment,
    getOrderReviews,
    upsertRiderReview,
    upsertProductReview,
    importLegacyRuntimeFilesOnce,
  };
}
