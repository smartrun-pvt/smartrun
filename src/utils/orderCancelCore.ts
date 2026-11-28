export interface CancelOrderInput {
  id: string;
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  totalAmount?: number | null;
  total?: number | null;
  finalAmount?: number | null;
  paymentId?: string | null;
  payment_id?: string | null;
  razorpayPaymentId?: string | null;
  razorpay_payment_id?: string | null;
  razorpayOrderId?: string | null;
  razorpay_order_id?: string | null;
}

export interface CustomerCancelOrderRpcResult {
  success: boolean;
  error?: string;
  payment_method?: string;
  payment_status?: string;
  razorpay_payment_id?: string;
  razorpay_order_id?: string;
  total_amount?: number;
}

export interface CancelOrderFlowResult {
  success: boolean;
  cancelled: boolean;
  refundStatus: 'initiated' | 'manual_processing' | 'not_applicable';
  refundId?: string;
  refundAmount?: number;
  message: string;
  toastType: 'success' | 'info' | 'error';
  error?: string;
  rpcData?: CustomerCancelOrderRpcResult | null;
}

export interface OrderCancelServiceDeps {
  callCancelRpc: (
    orderId: string,
    reason: string
  ) => Promise<{ data: CustomerCancelOrderRpcResult | null; error: any }>;
  callMarkManualRefundRpc: (
    orderId: string,
    errorReason: string
  ) => Promise<{ data: any; error: any }>;
  initiateRefund: (
    paymentId: string,
    amount: number,
    orderId: string,
    reason: string
  ) => Promise<{ success?: boolean; refundId?: string; message?: string }>;
  onCancelledLocally?: (orderId: string, reason: string) => void | Promise<void>;
}

export const MANUAL_REFUND_MESSAGE = 'Refund will be processed manually within 24 hours';

export function createOrderCancelService(deps: OrderCancelServiceDeps) {
  async function cancelOrderWithRefund(
    order: CancelOrderInput,
    reason: string = 'Customer requested cancellation',
    options?: { displayOrderNumber?: string }
  ): Promise<CancelOrderFlowResult> {
    const cleanOrderId = String(order?.id || '').trim();
    const cleanReason = String(reason || '').trim() || 'Customer requested cancellation';
    const orderLabel = options?.displayOrderNumber ? `Order #${options.displayOrderNumber}` : 'Order';

    if (!cleanOrderId) {
      return {
        success: false,
        cancelled: false,
        refundStatus: 'not_applicable',
        message: 'Invalid order ID.',
        toastType: 'error',
        error: 'Invalid order ID.',
      };
    }

    // 1. Authoritative cancellation via customer_cancel_order RPC (requires signed-in user)
    let rpcData: CustomerCancelOrderRpcResult | null = null;
    let rpcError: any = null;
    try {
      const res = await deps.callCancelRpc(cleanOrderId, cleanReason);
      rpcData = res?.data ?? null;
      rpcError = res?.error ?? null;
    } catch (err: any) {
      rpcError = err;
    }

    if (rpcError) {
      const msg = rpcError?.message || 'Could not cancel order. Please try again.';
      return {
        success: false,
        cancelled: false,
        refundStatus: 'not_applicable',
        message: msg,
        toastType: 'error',
        error: msg,
        rpcData,
      };
    }

    if (!rpcData || rpcData.success === false) {
      const msg = rpcData?.error || 'This order can no longer be cancelled as per policy.';
      return {
        success: false,
        cancelled: false,
        refundStatus: 'not_applicable',
        message: msg,
        toastType: 'error',
        error: msg,
        rpcData,
      };
    }

    // 2. Sync local client order state immediately after authoritative cancel succeeds
    if (deps.onCancelledLocally) {
      try {
        await deps.onCancelledLocally(cleanOrderId, cleanReason);
      } catch {
        // Never fail cancellation result because of local cache sync
      }
    }

    // 3. Determine refund eligibility from authoritative RPC response with order fallbacks
    const returnedMethod = String(rpcData.payment_method || order.paymentMethod || '')
      .trim()
      .toLowerCase();
    const returnedStatus = String(rpcData.payment_status || order.paymentStatus || '')
      .trim()
      .toLowerCase();
    const isPaid =
      (returnedMethod !== 'cod' && returnedMethod !== '' && returnedMethod !== 'cash') ||
      returnedStatus === 'paid';

    const refundAmount =
      typeof rpcData.total_amount === 'number' && rpcData.total_amount > 0
        ? rpcData.total_amount
        : Number(order.totalAmount ?? order.total ?? order.finalAmount ?? 0);

    const razorpayPaymentId = String(
      rpcData.razorpay_payment_id ||
        order.razorpay_payment_id ||
        order.razorpayPaymentId ||
        order.paymentId ||
        order.payment_id ||
        ''
    ).trim();

    if (isPaid && refundAmount > 0) {
      if (razorpayPaymentId) {
        try {
          // Always pass order.id so server /api/razorpay/refund can verify order ownership
          const refundRes = await deps.initiateRefund(
            razorpayPaymentId,
            refundAmount,
            cleanOrderId,
            cleanReason
          );
          return {
            success: true,
            cancelled: true,
            refundStatus: 'initiated',
            refundId: refundRes?.refundId,
            refundAmount,
            message: `${orderLabel} cancelled. 100% refund of ₹${refundAmount.toLocaleString('en-IN')} initiated directly via Razorpay back to your source account! (Ref: ${refundRes?.refundId || 'Processed'})`,
            toastType: 'success',
            rpcData,
          };
        } catch (refundErr: any) {
          const failureReason = refundErr?.message || 'Automatic refund failed';
          try {
            await deps.callMarkManualRefundRpc(cleanOrderId, failureReason);
          } catch {
            // Non-blocking fallback flag
          }
          return {
            success: true,
            cancelled: true,
            refundStatus: 'manual_processing',
            refundAmount,
            message: MANUAL_REFUND_MESSAGE,
            toastType: 'error',
            error: failureReason,
            rpcData,
          };
        }
      } else {
        const missingIdReason = 'No payment identifier recorded for this order';
        try {
          await deps.callMarkManualRefundRpc(cleanOrderId, missingIdReason);
        } catch {
          // Non-blocking fallback flag
        }
        return {
          success: true,
          cancelled: true,
          refundStatus: 'manual_processing',
          refundAmount,
          message: MANUAL_REFUND_MESSAGE,
          toastType: 'error',
          error: missingIdReason,
          rpcData,
        };
      }
    }

    return {
      success: true,
      cancelled: true,
      refundStatus: 'not_applicable',
      refundAmount: 0,
      message: `${orderLabel} cancelled successfully. ₹0 charged (COD).`,
      toastType: 'info',
      rpcData,
    };
  }

  return {
    cancelOrderWithRefund,
  };
}
