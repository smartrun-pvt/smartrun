import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createSupabaseRuntimeStore,
  normalizeRiderAssignment,
} from "./supabaseRuntimeStore";

function createFakeSupabase() {
  const tables: Record<string, Map<string, Record<string, any>>> = {
    welcomed_users: new Map(),
    delivered_emails_sent: new Map(),
    rider_assignments: new Map(),
    order_reviews: new Map(),
  };

  const upsertCalls: Array<{ table: string; count: number; onConflict: string }> = [];

  const sb = {
    from(table: string) {
      const store = tables[table];
      if (!store) throw new Error(`Unknown table: ${table}`);

      return {
        upsert(rows: any, opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
          const list = Array.isArray(rows) ? rows : [rows];
          const conflictKey = opts?.onConflict || "id";
          upsertCalls.push({ table, count: list.length, onConflict: conflictKey });
          for (const row of list) {
            const pk = String(row[conflictKey]);
            if (opts?.ignoreDuplicates && store.has(pk)) continue;
            store.set(pk, { ...row });
          }
          return Promise.resolve({ data: list, error: null });
        },
        select(_cols?: string) {
          let filters: Array<(row: Record<string, any>) => boolean> = [];
          let limitCount: number | null = null;

          const builder: any = {
            eq(col: string, val: any) {
              filters.push((row) => row[col] === val);
              return builder;
            },
            in(col: string, vals: any[]) {
              const set = new Set(vals);
              filters.push((row) => set.has(row[col]));
              return builder;
            },
            limit(n: number) {
              limitCount = n;
              return builder;
            },
            maybeSingle() {
              const matched = Array.from(store.values()).filter((r) => filters.every((fn) => fn(r)));
              return Promise.resolve({ data: matched[0] || null, error: null });
            },
            then(resolve: any, reject: any) {
              let matched = Array.from(store.values()).filter((r) => filters.every((fn) => fn(r)));
              if (limitCount !== null) matched = matched.slice(0, limitCount);
              return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },
  };

  return { sb, tables, upsertCalls };
}

const shortCodeHelper = (id: string) =>
  String(id || "")
    .replace(/^#/, "")
    .replace(/-/g, "")
    .slice(0, 8)
    .toUpperCase();

test("welcomed_users persists normalized emails in Supabase and skips internal phone emails", async () => {
  const { sb, tables } = createFakeSupabase();
  const store = createSupabaseRuntimeStore({
    getSupabase: () => sb,
    hasServiceRoleKey: () => true,
    getShortOrderCode: shortCodeHelper,
    dataDir: os.tmpdir(),
  });

  assert.equal(await store.isUserWelcomed("Alice@Example.com"), false);
  await store.recordWelcomedUser("  Alice@Example.com ");
  assert.equal(await store.isUserWelcomed("alice@example.com"), true);
  assert.ok(tables.welcomed_users.has("alice@example.com"));

  // Internal phone accounts must never be written to welcomed_users
  await store.recordWelcomedUser("p9876543210@girirajpower.internal");
  assert.equal(tables.welcomed_users.size, 1);
  assert.equal(await store.isUserWelcomed("p9876543210@girirajpower.internal"), true);
});

test("delivered_emails_sent deduplicates across full UUID, 8-char short code, and #short code", async () => {
  const { sb, tables } = createFakeSupabase();
  const store = createSupabaseRuntimeStore({
    getSupabase: () => sb,
    hasServiceRoleKey: () => true,
    getShortOrderCode: shortCodeHelper,
    dataDir: os.tmpdir(),
  });

  const uuid = "de7a0e6c-a824-472b-8e28-18ac425083a6";
  assert.equal(await store.isDeliveredEmailSent(uuid), false);

  await store.recordDeliveredEmailSent(uuid, "Customer@Example.com");
  assert.equal(tables.delivered_emails_sent.size, 3);
  assert.equal(tables.delivered_emails_sent.get(uuid)?.recipient_email, "customer@example.com");

  // Fresh store instance reading strictly from Supabase (empty local memory cache)
  const freshStore = createSupabaseRuntimeStore({
    getSupabase: () => sb,
    hasServiceRoleKey: () => true,
    getShortOrderCode: shortCodeHelper,
    dataDir: os.tmpdir(),
  });

  assert.equal(await freshStore.isDeliveredEmailSent(uuid), true);
  assert.equal(await freshStore.isDeliveredEmailSent("DE7A0E6C"), true);
  assert.equal(await freshStore.isDeliveredEmailSent("#DE7A0E6C"), true);
  assert.equal(await freshStore.isDeliveredEmailSent("00000000-0000-0000-0000-000000000000"), false);
});

test("rider_assignments preserves identical camelCase and snake_case response fields across Supabase round-trip", async () => {
  const { sb, tables } = createFakeSupabase();
  const store = createSupabaseRuntimeStore({
    getSupabase: () => sb,
    hasServiceRoleKey: () => true,
    getShortOrderCode: shortCodeHelper,
    dataDir: os.tmpdir(),
  });

  const orderId = "ord-9988";
  const inputRider = normalizeRiderAssignment(orderId, {
    id: "rider_42",
    name: "Debabrata Das",
    phone: "+91 87774 00280",
    rating: 4.9,
    totalDeliveries: 168,
    vehicleType: "Express Delivery Bike",
    vehicleNumber: "WB 02 AR 4491",
    avatarUrl: "https://www.smartrun.in/rider.png",
    assignedAt: "2026-11-28T10:00:00.000Z",
  });

  await store.upsertRiderAssignment(orderId, inputRider);
  assert.ok(tables.rider_assignments.has(orderId));

  // Read back from fresh instance (cold container)
  const coldStore = createSupabaseRuntimeStore({
    getSupabase: () => sb,
    hasServiceRoleKey: () => true,
    getShortOrderCode: shortCodeHelper,
    dataDir: os.tmpdir(),
  });

  const loaded = await coldStore.getRiderAssignment(orderId);
  assert.deepEqual(loaded, inputRider);
});

test("order_reviews merges riderReview and productReview independently without overwriting the other", async () => {
  const { sb } = createFakeSupabase();
  const store = createSupabaseRuntimeStore({
    getSupabase: () => sb,
    hasServiceRoleKey: () => true,
    getShortOrderCode: shortCodeHelper,
    dataDir: os.tmpdir(),
  });

  const orderId = "ord-rev-1";
  const initial = await store.getOrderReviews(orderId);
  assert.deepEqual(initial, { orderId, riderReview: null, productReview: null });

  const riderRev = {
    rating: 5,
    comment: "Fast delivery",
    tags: ["On time"],
    riderName: "Debabrata Das",
    userId: "user-1",
    createdAt: "2026-11-28T11:00:00.000Z",
  };
  await store.upsertRiderReview(orderId, riderRev);

  const productRev = {
    rating: 4,
    comment: "Genuine Havells cable",
    tags: ["Authentic"],
    userId: "user-1",
    userName: "Rohan",
    createdAt: "2026-11-28T11:05:00.000Z",
  };
  await store.upsertProductReview(orderId, productRev);

  const coldStore = createSupabaseRuntimeStore({
    getSupabase: () => sb,
    hasServiceRoleKey: () => true,
    getShortOrderCode: shortCodeHelper,
    dataDir: os.tmpdir(),
  });

  const loaded = await coldStore.getOrderReviews(orderId);
  assert.deepEqual(loaded, {
    orderId,
    riderReview: riderRev,
    productReview: productRev,
  });
});

test("importLegacyRuntimeFilesOnce upserts existing legacy JSON files once and ignores missing files", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "smartrun-legacy-import-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "welcomed_users.json"),
      JSON.stringify(["UserOne@Example.com", "userone@example.com", "p9876543210@girirajpower.internal"]),
      "utf-8"
    );
    fs.writeFileSync(
      path.join(tmpDir, "delivered_emails_sent.json"),
      JSON.stringify(["DE7A0E6C", "#DE7A0E6C"]),
      "utf-8"
    );
    fs.writeFileSync(
      path.join(tmpDir, "rider_assignments.json"),
      JSON.stringify({
        "ord-legacy-1": {
          id: "rider_legacy",
          name: "Subhajit Roy",
          phone: "+91 90000 11111",
          rating: 4.8,
          totalDeliveries: 120,
          vehicleType: "Cargo Scooter",
          vehicleNumber: "WB 04 XY 1234",
          avatarUrl: null,
          assignedAt: "2026-11-20T09:00:00.000Z",
        },
      }),
      "utf-8"
    );
    fs.writeFileSync(
      path.join(tmpDir, "order_reviews.json"),
      JSON.stringify({
        "ord-legacy-1": {
          orderId: "ord-legacy-1",
          riderReview: {
            rating: 5,
            comment: "Polite",
            tags: ["Polite"],
            riderName: "Subhajit Roy",
            userId: "u-9",
            createdAt: "2026-11-20T10:00:00.000Z",
          },
        },
      }),
      "utf-8"
    );

    const { sb, tables, upsertCalls } = createFakeSupabase();
    const store = createSupabaseRuntimeStore({
      getSupabase: () => sb,
      hasServiceRoleKey: () => true,
      getShortOrderCode: shortCodeHelper,
      dataDir: tmpDir,
    });

    const firstReport = await store.importLegacyRuntimeFilesOnce();
    assert.equal(firstReport.ran, true);
    assert.equal(firstReport.usedSupabase, true);
    assert.equal(firstReport.errors.length, 0);
    assert.deepEqual(firstReport.imported, {
      welcomed_users: 1,
      delivered_emails_sent: 2,
      rider_assignments: 1,
      order_reviews: 1,
    });
    assert.equal(tables.welcomed_users.size, 1);
    assert.equal(tables.delivered_emails_sent.size, 2);
    assert.equal(tables.rider_assignments.size, 1);
    assert.equal(tables.order_reviews.size, 1);

    const callCountAfterFirst = upsertCalls.length;
    // Second invocation must be a no-op (single-flight one-time import)
    const secondReport = await store.importLegacyRuntimeFilesOnce();
    assert.equal(secondReport, firstReport);
    assert.equal(upsertCalls.length, callCountAfterFirst);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("runtime store never calls Supabase when SUPABASE_SERVICE_ROLE_KEY is unavailable", async () => {
  let supabaseCalled = false;
  const store = createSupabaseRuntimeStore({
    getSupabase: () => {
      supabaseCalled = true;
      return null;
    },
    hasServiceRoleKey: () => false,
    getShortOrderCode: shortCodeHelper,
    dataDir: path.join(os.tmpdir(), "nonexistent-smartrun-dir-" + Date.now()),
  });

  await store.recordWelcomedUser("fallback@example.com");
  assert.equal(await store.isUserWelcomed("fallback@example.com"), true);
  assert.equal(supabaseCalled, false);
});

test("static guardrail: server.ts contains zero local JSON reads/writes for the 4 migrated runtime tables", () => {
  const serverSource = fs.readFileSync(path.join(process.cwd(), "server.ts"), "utf-8");
  const forbiddenPatterns = [
    "welcomed_users.json",
    "order_reviews.json",
    "rider_assignments.json",
    "delivered_emails_sent.json",
    "loadRiderAssignmentsFile",
    "writeRiderAssignmentsFile",
    "loadOrderReviewsFile",
    "writeOrderReviewsFile",
    "loadWelcomedUsersFile",
    "loadDeliveredEmailsFile",
  ];

  for (const token of forbiddenPatterns) {
    assert.equal(
      serverSource.includes(token),
      false,
      `server.ts must not reference legacy local JSON store symbol: ${token}`
    );
  }
});

test("legacy import preserves newer Supabase rows (ignoreDuplicates) and survives DB rejections", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "smartrun-legacy-noclover-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "rider_assignments.json"),
      JSON.stringify({
        "ord-existing": {
          id: "rider_stale",
          name: "Stale Rider",
          phone: "+91 90000 00000",
          rating: 99,
        },
      }),
      "utf-8"
    );

    const { sb, tables } = createFakeSupabase();
    tables.rider_assignments.set("ord-existing", {
      order_id: "ord-existing",
      rider_id: "rider_live",
      name: "Live Supabase Rider",
      phone: "+91 87774 00280",
      rating: 4.9,
      total_deliveries: 200,
      vehicle_type: "Express Delivery Bike",
      vehicle_number: "WB 02 AR 4491",
      avatar_url: null,
      assigned_at: "2026-11-28T12:00:00.000Z",
    });

    const store = createSupabaseRuntimeStore({
      getSupabase: () => sb,
      hasServiceRoleKey: () => true,
      getShortOrderCode: shortCodeHelper,
      dataDir: tmpDir,
    });

    await store.importLegacyRuntimeFilesOnce();
    assert.equal(tables.rider_assignments.get("ord-existing")?.name, "Live Supabase Rider");

    // Rating clamp guardrail for NUMERIC(3, 2)
    const clampedHigh = normalizeRiderAssignment("ord-clamp", { rating: 99 });
    const clampedLow = normalizeRiderAssignment("ord-clamp", { rating: -5 });
    assert.equal(clampedHigh.rating, 5);
    assert.equal(clampedLow.rating, 0);

    // Network rejection during legacy import must be captured in report.errors, never thrown
    const failingSb = {
      from() {
        return {
          upsert() {
            return Promise.reject(new Error("simulated network timeout"));
          },
        };
      },
    };
    const resilientStore = createSupabaseRuntimeStore({
      getSupabase: () => failingSb,
      hasServiceRoleKey: () => true,
      getShortOrderCode: shortCodeHelper,
      dataDir: tmpDir,
    });
    const report = await resilientStore.importLegacyRuntimeFilesOnce();
    assert.equal(report.ran, true);
    assert.ok(report.errors.some((e) => e.includes("simulated network timeout")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

