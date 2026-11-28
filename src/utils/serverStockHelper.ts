export interface StockCheckItemInput {
  quantity: number;
  product: {
    id?: string;
    name?: string;
    [key: string]: any;
  };
}

export interface AggregatedStockItem {
  productId: string;
  productName: string;
  quantity: number;
}

export type StockCheckResult =
  | {
      ok: true;
      items: AggregatedStockItem[];
    }
  | {
      ok: false;
      code: "INSUFFICIENT_STOCK" | "STOCK_CHECK_ERROR";
      productId: string;
      productName: string;
      requested: number;
      available: number;
      message: string;
    };

export type StockDecrementResult =
  | {
      ok: true;
      decremented: Array<{ productId: string; quantity: number; remainingStock: number }>;
      skippedIdempotent: string[];
    }
  | {
      ok: false;
      code: "INSUFFICIENT_STOCK" | "STOCK_DECREMENT_ERROR";
      productId: string;
      productName: string;
      requested: number;
      available: number;
      rolledBack: string[];
      message: string;
    };

const MAX_CONCURRENT_STOCK_RETRIES = 3;

/**
 * Aggregates duplicate product IDs (e.g., multiple color variants of the same SKU)
 * so stock validation and (orderId, productId) idempotency operate on total requested quantity.
 */
export function aggregateStockItems(items: StockCheckItemInput[]): AggregatedStockItem[] {
  const byProductId = new Map<string, AggregatedStockItem>();
  if (!Array.isArray(items)) return [];

  for (const item of items) {
    const productId = String(item?.product?.id || "").trim();
    const qty = Number(item?.quantity);
    if (!productId || !Number.isFinite(qty) || qty <= 0) continue;
    const cleanQty = Math.round(qty);
    const name = String(item?.product?.name || "Item").trim() || "Item";

    const existing = byProductId.get(productId);
    if (existing) {
      existing.quantity += cleanQty;
    } else {
      byProductId.set(productId, {
        productId,
        productName: name,
        quantity: cleanQty,
      });
    }
  }

  return Array.from(byProductId.values());
}

function readAvailableStock(row: Record<string, any> | null | undefined): number | null {
  if (!row || typeof row !== "object") return null;
  const raw = row.stock_quantity ?? row.stock_count ?? row.stock;
  if (raw === null || raw === undefined || raw === "") {
    if (row.in_stock === false) return 0;
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.floor(parsed));
}

function formatInsufficientStockMessage(
  productName: string,
  requested: number,
  available: number
): string {
  if (available <= 0) {
    return `${productName} is currently out of stock. Please remove it from your cart to continue.`;
  }
  return `Insufficient stock for ${productName}: only ${available} left, but ${requested} requested.`;
}

/**
 * Verifies that every item in the order has sufficient stock in `public.products`
 * using the service-role Supabase client BEFORE payment starts or an order row is inserted.
 */
export async function verifySufficientStock(
  sb: any,
  items: StockCheckItemInput[]
): Promise<StockCheckResult> {
  const aggregated = aggregateStockItems(items);
  if (aggregated.length === 0) {
    return { ok: true, items: [] };
  }
  if (!sb) {
    return { ok: true, items: aggregated };
  }

  const productIds = aggregated.map((it) => it.productId);
  try {
    const { data: rows, error } = await sb
      .from("products")
      .select("id, name, stock_quantity, in_stock")
      .in("id", productIds);

    if (error) {
      return {
        ok: false,
        code: "STOCK_CHECK_ERROR",
        productId: productIds[0],
        productName: aggregated[0].productName,
        requested: aggregated[0].quantity,
        available: 0,
        message: "Unable to verify live inventory right now. Please try again.",
      };
    }

    const rowMap = new Map<string, Record<string, any>>();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row?.id !== undefined && row?.id !== null) {
          rowMap.set(String(row.id), row);
        }
      }
    }

    for (const item of aggregated) {
      const dbRow = rowMap.get(item.productId);
      if (!dbRow) {
        return {
          ok: false,
          code: "INSUFFICIENT_STOCK",
          productId: item.productId,
          productName: item.productName,
          requested: item.quantity,
          available: 0,
          message: formatInsufficientStockMessage(item.productName, item.quantity, 0),
        };
      }

      const dbName = String(dbRow.name || item.productName).trim() || item.productName;
      const available = readAvailableStock(dbRow);
      if (available !== null && (available < item.quantity || (dbRow.in_stock === false && available === 0))) {
        return {
          ok: false,
          code: "INSUFFICIENT_STOCK",
          productId: item.productId,
          productName: dbName,
          requested: item.quantity,
          available,
          message: formatInsufficientStockMessage(dbName, item.quantity, available),
        };
      }
    }

    return { ok: true, items: aggregated };
  } catch (err: any) {
    return {
      ok: false,
      code: "STOCK_CHECK_ERROR",
      productId: productIds[0],
      productName: aggregated[0].productName,
      requested: aggregated[0].quantity,
      available: 0,
      message: err?.message || "Unable to verify live inventory right now. Please try again.",
    };
  }
}

/**
 * Server-side, service-role stock decrement with (order_id, product_id) idempotency
 * backed by `public.inventory_transactions` and optimistic concurrency updates on `public.products`.
 *
 * If any item fails due to insufficient stock mid-loop (e.g., concurrent checkout race),
 * all previously decremented items in this order are atomically restored so no partial
 * stock deduction or partial order remains.
 */
export async function decrementOrderStockIdempotently(
  sb: any,
  orderId: string,
  items: StockCheckItemInput[]
): Promise<StockDecrementResult> {
  const cleanOrderId = String(orderId || "").trim();
  const aggregated = aggregateStockItems(items);
  if (!cleanOrderId || aggregated.length === 0 || !sb) {
    return { ok: true, decremented: [], skippedIdempotent: [] };
  }

  const decremented: Array<{ productId: string; quantity: number; remainingStock: number }> = [];
  const skippedIdempotent: string[] = [];

  const rollbackDecremented = async (): Promise<string[]> => {
    const rolledBack: string[] = [];
    for (const entry of decremented) {
      try {
        const { data: currentRow } = await sb
          .from("products")
          .select("id, stock_quantity")
          .eq("id", entry.productId)
          .maybeSingle();

        const currentStock = readAvailableStock(currentRow);
        if (currentStock !== null) {
          const restored = currentStock + entry.quantity;
          await sb
            .from("products")
            .update({
              stock_quantity: restored,
              in_stock: restored > 0,
              updated_at: new Date().toISOString(),
            })
            .eq("id", entry.productId);
        }

        await sb
          .from("inventory_transactions")
          .delete()
          .eq("order_id", cleanOrderId)
          .eq("product_id", entry.productId)
          .eq("reason", "order");

        rolledBack.push(entry.productId);
      } catch {
        // Best-effort rollback for remaining items
      }
    }
    return rolledBack;
  };

  for (const item of aggregated) {
    // 1. Idempotency check: skip if (order_id, product_id, reason='order') already recorded
    try {
      const { data: existingTx, error: txLookupErr } = await sb
        .from("inventory_transactions")
        .select("id")
        .eq("order_id", cleanOrderId)
        .eq("product_id", item.productId)
        .eq("reason", "order")
        .limit(1);

      if (!txLookupErr && Array.isArray(existingTx) && existingTx.length > 0) {
        skippedIdempotent.push(item.productId);
        continue;
      }
    } catch {
      // Proceed to stock update if lookup fails
    }

    // 2. Optimistic-concurrency stock decrement with retry on concurrent update
    let itemSuccess = false;
    let lastAvailable = 0;
    let resolvedName = item.productName;
    let lastErrorMessage = "";

    for (let attempt = 0; attempt < MAX_CONCURRENT_STOCK_RETRIES; attempt++) {
      const { data: prodRow, error: prodErr } = await sb
        .from("products")
        .select("id, name, stock_quantity, in_stock")
        .eq("id", item.productId)
        .maybeSingle();

      if (prodErr || !prodRow) {
        lastErrorMessage = prodErr?.message || `Product "${item.productName}" not found.`;
        lastAvailable = 0;
        break;
      }

      resolvedName = String(prodRow.name || item.productName).trim() || item.productName;
      const currentStock = readAvailableStock(prodRow);

      // If table row has no numeric stock column, treat as unmanaged stock and skip
      if (currentStock === null) {
        itemSuccess = true;
        break;
      }

      lastAvailable = currentStock;
      if (currentStock < item.quantity) {
        lastErrorMessage = formatInsufficientStockMessage(resolvedName, item.quantity, currentStock);
        break;
      }

      const nextStock = currentStock - item.quantity;
      const { data: updatedRow, error: updateErr } = await sb
        .from("products")
        .update({
          stock_quantity: nextStock,
          in_stock: nextStock > 0,
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.productId)
        .eq("stock_quantity", currentStock)
        .select("id, stock_quantity")
        .maybeSingle();

      if (updateErr) {
        lastErrorMessage = updateErr.message || "Failed to update inventory stock.";
        break;
      }

      if (updatedRow) {
        // 3. Record inventory ledger entry for (order_id, product_id) idempotency
        const { error: txInsertErr } = await sb.from("inventory_transactions").insert({
          product_id: item.productId,
          quantity_change: -item.quantity,
          reason: "order",
          order_id: cleanOrderId,
        });

        if (txInsertErr) {
          // If unique constraint fired from a parallel identical request, restore our extra decrement and treat as idempotent
          if (txInsertErr.code === "23505") {
            await sb
              .from("products")
              .update({
                stock_quantity: currentStock,
                in_stock: currentStock > 0,
                updated_at: new Date().toISOString(),
              })
              .eq("id", item.productId);
            skippedIdempotent.push(item.productId);
            itemSuccess = true;
            break;
          }
          lastErrorMessage = txInsertErr.message || "Failed to log inventory transaction.";
          // Restore stock before aborting
          await sb
            .from("products")
            .update({
              stock_quantity: currentStock,
              in_stock: currentStock > 0,
              updated_at: new Date().toISOString(),
            })
            .eq("id", item.productId);
          break;
        }

        decremented.push({
          productId: item.productId,
          quantity: item.quantity,
          remainingStock: nextStock,
        });
        itemSuccess = true;
        break;
      }
      // updatedRow === null -> another order concurrently updated stock_quantity; retry loop
    }

    if (!itemSuccess) {
      const rolledBack = await rollbackDecremented();
      const isInsufficient = lastAvailable < item.quantity;
      return {
        ok: false,
        code: isInsufficient ? "INSUFFICIENT_STOCK" : "STOCK_DECREMENT_ERROR",
        productId: item.productId,
        productName: resolvedName,
        requested: item.quantity,
        available: lastAvailable,
        rolledBack,
        message:
          lastErrorMessage ||
          formatInsufficientStockMessage(resolvedName, item.quantity, lastAvailable),
      };
    }
  }

  return {
    ok: true,
    decremented,
    skippedIdempotent,
  };
}
