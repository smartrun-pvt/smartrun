import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DELIVERY_PARTNER_ALLOWED_COLUMNS,
  DELIVERY_PARTNER_FORBIDDEN_COLUMNS,
  DELIVERY_PARTNER_PUBLIC_COLUMNS,
} from "./deliveryPartnerPolicy";

test("DELIVERY_PARTNER_PUBLIC_COLUMNS selects only the exact 9 non-sensitive columns", () => {
  const expectedColumns = [
    "id",
    "name",
    "full_name",
    "phone",
    "phone_number",
    "vehicle_number",
    "vehicle_type",
    "rating",
    "avatar_url",
  ];

  const parsed = DELIVERY_PARTNER_PUBLIC_COLUMNS.split(",").map((c) => c.trim());
  assert.deepEqual(parsed, expectedColumns);
  assert.deepEqual(Array.from(DELIVERY_PARTNER_ALLOWED_COLUMNS), expectedColumns);

  for (const forbidden of DELIVERY_PARTNER_FORBIDDEN_COLUMNS) {
    assert.equal(
      parsed.includes(forbidden),
      false,
      `Forbidden delivery_partners column must never be selected on client: ${forbidden}`
    );
  }
});

test("static guardrail: supabaseService uses explicit delivery_partners columns, no prefetch, and no client decrement_stock", () => {
  const svcSource = fs.readFileSync(
    path.join(process.cwd(), "src", "services", "supabaseService.ts"),
    "utf-8"
  );

  // Must use DELIVERY_PARTNER_PUBLIC_COLUMNS allowlist
  assert.equal(
    svcSource.includes("DELIVERY_PARTNER_PUBLIC_COLUMNS"),
    true,
    "supabaseService.ts must select delivery_partners using DELIVERY_PARTNER_PUBLIC_COLUMNS"
  );

  // Must never select('*') on delivery_partners or prefetch limit(50)
  assert.equal(
    /from\(['"]delivery_partners['"]\)\s*\.\s*select\(\s*['"]\*['"]\s*\)/.test(svcSource),
    false,
    "supabaseService.ts must never run .from('delivery_partners').select('*')"
  );
  assert.equal(
    svcSource.includes("prefetch active delivery partners"),
    false,
    "supabaseService.ts must not prefetch all active delivery partners"
  );

  // Must never call decrement_stock RPC from the client
  assert.equal(
    svcSource.includes("rpc('decrement_stock'") || svcSource.includes('rpc("decrement_stock"'),
    false,
    "Client supabaseService.ts must not call decrement_stock RPC directly"
  );
});

test("static guardrail: server.ts and client components contain zero hardcoded sample rider defaults", () => {
  const serverSource = fs.readFileSync(path.join(process.cwd(), "server.ts"), "utf-8");
  const runtimeStoreSource = fs.readFileSync(
    path.join(process.cwd(), "src", "utils", "supabaseRuntimeStore.ts"),
    "utf-8"
  );
  const liveOrderSource = fs.readFileSync(
    path.join(process.cwd(), "src", "components", "orders", "LiveOrderPage.tsx"),
    "utf-8"
  );
  const orderHistorySource = fs.readFileSync(
    path.join(process.cwd(), "src", "components", "OrderHistoryView.tsx"),
    "utf-8"
  );

  for (const [name, src] of [
    ["server.ts", serverSource],
    ["supabaseRuntimeStore.ts", runtimeStoreSource],
    ["LiveOrderPage.tsx", liveOrderSource],
    ["OrderHistoryView.tsx", orderHistorySource],
  ] as const) {
    assert.equal(src.includes("WB 02 AR 4491"), false, `${name} must not contain hardcoded vehicle WB 02 AR 4491`);
    assert.equal(src.includes("Debabrata Das"), false, `${name} must not contain hardcoded sample rider Debabrata Das`);
  }
});
