import test from "node:test";
import assert from "node:assert/strict";
import { createOrderCancelService, MANUAL_REFUND_MESSAGE } from "./orderCancelCore";

test("shared cancel helper cancels COD order without invoking Razorpay refund or manual flag", async () => {
  let refundCalled = false;
  let manualFlagCalled = false;
  const synced: Array<{ orderId: string; reason: string }> = [];

  const svc = createOrderCancelService({
    callCancelRpc: async () => ({
      data: {
        success: true,
        payment_method: "cod",
        payment_status: "pending",
        total_amount: 1200,
      },
      error: null,
    }),
    callMarkManualRefundRpc: async () => {
      manualFlagCalled = true;
      return { data: { success: true }, error: null };
    },
    initiateRefund: async () => {
      refundCalled = true;
      return { success: true, refundId: "rfnd_unexpected" };
    },
    onCancelledLocally: (orderId, reason) => {
      synced.push({ orderId, reason });
    },
  });

  const res = await svc.cancelOrderWithRefund(
    { id: "ord-cod-1", paymentMethod: "cod", totalAmount: 1200 },
    "Changed my mind",
    { displayOrderNumber: "ORDCOD1" }
  );

  assert.equal(res.success, true);
  assert.equal(res.cancelled, true);
  assert.equal(res.refundStatus, "not_applicable");
  assert.equal(res.toastType, "info");
  assert.equal(refundCalled, false);
  assert.equal(manualFlagCalled, false);
  assert.deepEqual(synced, [{ orderId: "ord-cod-1", reason: "Changed my mind" }]);
});

test("shared cancel helper initiates Razorpay refund on paid order and passes authoritative order.id", async () => {
  const refundArgs: any[] = [];
  let manualFlagCalled = false;

  const svc = createOrderCancelService({
    callCancelRpc: async () => ({
      data: {
        success: true,
        payment_method: "upi",
        payment_status: "paid",
        razorpay_payment_id: "pay_live_12345",
        total_amount: 2450,
      },
      error: null,
    }),
    callMarkManualRefundRpc: async () => {
      manualFlagCalled = true;
      return { data: { success: true }, error: null };
    },
    initiateRefund: async (paymentId, amount, orderId, reason) => {
      refundArgs.push({ paymentId, amount, orderId, reason });
      return { success: true, refundId: "rfnd_live_987" };
    },
  });

  const res = await svc.cancelOrderWithRefund(
    { id: "11111111-1111-4111-8111-111111111111", paymentMethod: "upi", totalAmount: 2450 },
    "Ordered wrong cable gauge"
  );

  assert.equal(res.success, true);
  assert.equal(res.cancelled, true);
  assert.equal(res.refundStatus, "initiated");
  assert.equal(res.refundId, "rfnd_live_987");
  assert.equal(res.toastType, "success");
  assert.equal(manualFlagCalled, false);
  assert.deepEqual(refundArgs, [
    {
      paymentId: "pay_live_12345",
      amount: 2450,
      orderId: "11111111-1111-4111-8111-111111111111",
      reason: "Ordered wrong cable gauge",
    },
  ]);
});

test("shared cancel helper calls mark_refund_manual_processing and shows 24h manual message when Razorpay refund fails", async () => {
  const manualCalls: Array<{ orderId: string; errorReason: string }> = [];

  const svc = createOrderCancelService({
    callCancelRpc: async () => ({
      data: {
        success: true,
        payment_method: "card",
        payment_status: "paid",
        razorpay_payment_id: "pay_live_999",
        total_amount: 3100,
      },
      error: null,
    }),
    callMarkManualRefundRpc: async (orderId, errorReason) => {
      manualCalls.push({ orderId, errorReason });
      return { data: { success: true }, error: null };
    },
    initiateRefund: async () => {
      throw new Error("Razorpay gateway timeout");
    },
  });

  const res = await svc.cancelOrderWithRefund(
    { id: "ord-paid-fail", paymentMethod: "card", totalAmount: 3100 },
    "Duplicate order"
  );

  assert.equal(res.success, true);
  assert.equal(res.cancelled, true);
  assert.equal(res.refundStatus, "manual_processing");
  assert.equal(res.message, MANUAL_REFUND_MESSAGE);
  assert.equal(res.message, "Refund will be processed manually within 24 hours");
  assert.equal(res.toastType, "error");
  assert.deepEqual(manualCalls, [
    { orderId: "ord-paid-fail", errorReason: "Razorpay gateway timeout" },
  ]);
});

test("shared cancel helper flags manual processing when paid order has no razorpay_payment_id", async () => {
  const manualCalls: Array<{ orderId: string; errorReason: string }> = [];
  let refundCalled = false;

  const svc = createOrderCancelService({
    callCancelRpc: async () => ({
      data: {
        success: true,
        payment_method: "upi",
        payment_status: "paid",
        total_amount: 850,
      },
      error: null,
    }),
    callMarkManualRefundRpc: async (orderId, errorReason) => {
      manualCalls.push({ orderId, errorReason });
      return { data: { success: true }, error: null };
    },
    initiateRefund: async () => {
      refundCalled = true;
      return { success: true };
    },
  });

  const res = await svc.cancelOrderWithRefund(
    { id: "ord-paid-nopayid", paymentMethod: "upi", totalAmount: 850 },
    "Mistake"
  );

  assert.equal(refundCalled, false);
  assert.equal(res.cancelled, true);
  assert.equal(res.refundStatus, "manual_processing");
  assert.equal(res.message, "Refund will be processed manually within 24 hours");
  assert.equal(manualCalls.length, 1);
  assert.equal(manualCalls[0].orderId, "ord-paid-nopayid");
});

test("shared cancel helper aborts cleanly when customer_cancel_order RPC rejects cancellation", async () => {
  let refundCalled = false;
  let synced = false;

  const svc = createOrderCancelService({
    callCancelRpc: async () => ({
      data: { success: false, error: "2-minute cancellation window has expired" },
      error: null,
    }),
    callMarkManualRefundRpc: async () => ({ data: null, error: null }),
    initiateRefund: async () => {
      refundCalled = true;
      return { success: true };
    },
    onCancelledLocally: () => {
      synced = true;
    },
  });

  const res = await svc.cancelOrderWithRefund(
    { id: "ord-expired", paymentMethod: "upi", paymentStatus: "paid", totalAmount: 999 },
    "Too late"
  );

  assert.equal(res.success, false);
  assert.equal(res.cancelled, false);
  assert.equal(res.message, "2-minute cancellation window has expired");
  assert.equal(refundCalled, false);
  assert.equal(synced, false);
});
