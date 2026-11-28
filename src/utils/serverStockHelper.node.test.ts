import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateStockItems,
  verifySufficientStock,
  decrementOrderStockIdempotently,
} from "./serverStockHelper";

function createFakeInventorySupabase(initialProducts: Array<{ id: string; name: string; stock_quantity: number; in_stock?: boolean }>) {
  const products = new Map<string, { id: string; name: string; stock_quantity: number; in_stock: boolean; updated_at?: string }>();
  for (const p of initialProducts) {
    products.set(p.id, {
      id: p.id,
      name: p.name,
      stock_quantity: p.stock_quantity,
      in_stock: p.in_stock ?? p.stock_quantity > 0,
    });
  }

  const transactions: Array<{
    id: string;
    product_id: string;
    quantity_change: number;
    reason: string;
    order_id: string;
  }> = [];

  const sb = {
    from(table: string) {
      if (table === "products") {
        return {
          select(_cols?: string) {
            let filterFn: (row: any) => boolean = () => true;
            const builder: any = {
              in(col: string, vals: any[]) {
                const set = new Set(vals.map(String));
                filterFn = (row) => set.has(String(row[col]));
                return builder;
              },
              eq(col: string, val: any) {
                const prev = filterFn;
                filterFn = (row) => prev(row) && row[col] === val;
                return builder;
              },
              maybeSingle() {
                const match = Array.from(products.values()).find(filterFn) || null;
                return Promise.resolve({ data: match ? { ...match } : null, error: null });
              },
              then(resolve: any, reject: any) {
                const matched = Array.from(products.values()).filter(filterFn).map((r) => ({ ...r }));
                return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
              },
            };
            return builder;
          },
          update(patch: Record<string, any>) {
            const filters: Array<(row: any) => boolean> = [];
            const builder: any = {
              eq(col: string, val: any) {
                filters.push((row) => row[col] === val);
                return builder;
              },
              select(_cols?: string) {
                return builder;
              },
              maybeSingle() {
                const match = Array.from(products.values()).find((row) => filters.every((f) => f(row)));
                if (!match) {
                  return Promise.resolve({ data: null, error: null });
                }
                Object.assign(match, patch);
                return Promise.resolve({ data: { ...match }, error: null });
              },
              then(resolve: any, reject: any) {
                const matches = Array.from(products.values()).filter((row) => filters.every((f) => f(row)));
                for (const m of matches) Object.assign(m, patch);
                return Promise.resolve({ data: matches, error: null }).then(resolve, reject);
              },
            };
            return builder;
          },
        };
      }

      if (table === "inventory_transactions") {
        return {
          select(_cols?: string) {
            const filters: Array<(row: any) => boolean> = [];
            let limitVal: number | null = null;
            const builder: any = {
              eq(col: string, val: any) {
                filters.push((row) => String(row[col]) === String(val));
                return builder;
              },
              limit(n: number) {
                limitVal = n;
                return builder;
              },
              then(resolve: any, reject: any) {
                let matched = transactions.filter((row) => filters.every((f) => f(row)));
                if (limitVal !== null) matched = matched.slice(0, limitVal);
                return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
              },
            };
            return builder;
          },
          insert(row: any) {
            const entry = {
              id: `tx_${transactions.length + 1}`,
              product_id: String(row.product_id),
              quantity_change: Number(row.quantity_change),
              reason: String(row.reason),
              order_id: String(row.order_id),
            };
            transactions.push(entry);
            return Promise.resolve({ data: entry, error: null });
          },
          delete() {
            const filters: Array<(row: any) => boolean> = [];
            const builder: any = {
              eq(col: string, val: any) {
                filters.push((row) => String(row[col]) === String(val));
                return builder;
              },
              then(resolve: any, reject: any) {
                for (let i = transactions.length - 1; i >= 0; i--) {
                  if (filters.every((f) => f(transactions[i]))) {
                    transactions.splice(i, 1);
                  }
                }
                return Promise.resolve({ data: null, error: null }).then(resolve, reject);
              },
            };
            return builder;
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return { sb, products, transactions };
}

test("aggregateStockItems merges duplicate product lines across color variants", () => {
  const agg = aggregateStockItems([
    { quantity: 2, product: { id: "prod-wire", name: "Polycab 1.5sqmm (Red)" } },
    { quantity: 3, product: { id: "prod-wire", name: "Polycab 1.5sqmm (Black)" } },
    { quantity: 1, product: { id: "prod-mcb", name: "Schneider 16A MCB" } },
  ]);

  assert.equal(agg.length, 2);
  assert.equal(agg[0].productId, "prod-wire");
  assert.equal(agg[0].quantity, 5);
  assert.equal(agg[1].productId, "prod-mcb");
  assert.equal(agg[1].quantity, 1);
});

test("verifySufficientStock rejects insufficient inventory before payment or order creation", async () => {
  const { sb } = createFakeInventorySupabase([
    { id: "prod-1", name: "Polycab FR Wire", stock_quantity: 2 },
  ]);

  const failRes = await verifySufficientStock(sb, [
    { quantity: 2, product: { id: "prod-1", name: "Polycab FR Wire" } },
    { quantity: 2, product: { id: "prod-1", name: "Polycab FR Wire" } },
  ]);
  assert.equal(failRes.ok, false);
  if (!failRes.ok) {
    assert.equal(failRes.code, "INSUFFICIENT_STOCK");
    assert.equal(failRes.available, 2);
    assert.equal(failRes.requested, 4);
    assert.match(failRes.message, /Insufficient stock for Polycab FR Wire/);
  }

  const okRes = await verifySufficientStock(sb, [
    { quantity: 2, product: { id: "prod-1", name: "Polycab FR Wire" } },
  ]);
  assert.equal(okRes.ok, true);
});

test("decrementOrderStockIdempotently decrements once per (order_id, product_id) and skips replays", async () => {
  const { sb, products, transactions } = createFakeInventorySupabase([
    { id: "prod-a", name: "Havells Switch", stock_quantity: 10 },
    { id: "prod-b", name: "Anchor Socket", stock_quantity: 3 },
  ]);

  const orderId = "de7a0e6c-a824-472b-8e28-18ac425083a6";
  const items = [
    { quantity: 4, product: { id: "prod-a", name: "Havells Switch" } },
    { quantity: 3, product: { id: "prod-b", name: "Anchor Socket" } },
  ];

  // First call decrements both items and records inventory_transactions
  const first = await decrementOrderStockIdempotently(sb, orderId, items);
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.decremented.length, 2);
    assert.equal(first.skippedIdempotent.length, 0);
  }
  assert.equal(products.get("prod-a")?.stock_quantity, 6);
  assert.equal(products.get("prod-a")?.in_stock, true);
  assert.equal(products.get("prod-b")?.stock_quantity, 0);
  assert.equal(products.get("prod-b")?.in_stock, false);
  assert.equal(transactions.length, 2);

  // Replaying the exact same (orderId, productId) must be idempotent — zero additional stock reduction!
  const replay = await decrementOrderStockIdempotently(sb, orderId, items);
  assert.equal(replay.ok, true);
  if (replay.ok) {
    assert.equal(replay.decremented.length, 0);
    assert.deepEqual(replay.skippedIdempotent, ["prod-a", "prod-b"]);
  }
  assert.equal(products.get("prod-a")?.stock_quantity, 6);
  assert.equal(products.get("prod-b")?.stock_quantity, 0);
  assert.equal(transactions.length, 2);
});

test("decrementOrderStockIdempotently rolls back earlier decremented items when a later item has insufficient stock", async () => {
  const { sb, products, transactions } = createFakeInventorySupabase([
    { id: "prod-ok", name: "LED Bulb", stock_quantity: 10 },
    { id: "prod-short", name: "Copper Earthing Rod", stock_quantity: 1 },
  ]);

  const res = await decrementOrderStockIdempotently(sb, "ord-race-1", [
    { quantity: 3, product: { id: "prod-ok", name: "LED Bulb" } },
    { quantity: 5, product: { id: "prod-short", name: "Copper Earthing Rod" } },
  ]);

  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, "INSUFFICIENT_STOCK");
    assert.equal(res.productId, "prod-short");
    assert.deepEqual(res.rolledBack, ["prod-ok"]);
  }

  // Stock for prod-ok must be fully restored and zero ledger entries left behind
  assert.equal(products.get("prod-ok")?.stock_quantity, 10);
  assert.equal(products.get("prod-short")?.stock_quantity, 1);
  assert.equal(transactions.length, 0);
});
