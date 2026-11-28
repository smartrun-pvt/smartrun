import { supabase } from '../lib/supabaseClient';
import { initiateRazorpayRefund } from './razorpayService';
import {
  createOrderCancelService,
  MANUAL_REFUND_MESSAGE,
  type CancelOrderInput,
  type CancelOrderFlowResult,
  type CustomerCancelOrderRpcResult,
  type OrderCancelServiceDeps,
} from '../utils/orderCancelCore';

export {
  createOrderCancelService,
  MANUAL_REFUND_MESSAGE,
  type CancelOrderInput,
  type CancelOrderFlowResult,
  type CustomerCancelOrderRpcResult,
  type OrderCancelServiceDeps,
};

type LocalCancelSyncCallback = (orderId: string, reason: string) => void | Promise<void>;

let localCancelSyncHandler: LocalCancelSyncCallback | null = null;

/**
 * Registers the local order cache synchronizer (called by supabaseService on load)
 * without introducing a circular module import.
 */
export function registerLocalOrderCancelSync(handler: LocalCancelSyncCallback): void {
  localCancelSyncHandler = handler;
}

const defaultOrderCancelService = createOrderCancelService({
  callCancelRpc: async (orderId: string, reason: string) => {
    const { data, error } = await supabase.rpc('customer_cancel_order', {
      p_order_id: orderId,
      p_reason: reason,
    });
    return { data: data as CustomerCancelOrderRpcResult | null, error };
  },
  callMarkManualRefundRpc: async (orderId: string, errorReason: string) => {
    const { data, error } = await supabase.rpc('mark_refund_manual_processing', {
      p_order_id: orderId,
      p_error: errorReason,
    });
    return { data, error };
  },
  initiateRefund: async (paymentId: string, amount: number, orderId: string, reason: string) => {
    return initiateRazorpayRefund(paymentId, amount, orderId, reason);
  },
  onCancelledLocally: async (orderId: string, reason: string) => {
    if (localCancelSyncHandler) {
      await localCancelSyncHandler(orderId, reason);
    }
  },
});

/**
 * Single shared customer cancellation + refund helper used across
 * LiveOrderPage, OrderHistoryView, and supabaseService.
 */
export async function cancelOrderWithRefund(
  order: CancelOrderInput,
  reason: string = 'Customer requested cancellation',
  options?: { displayOrderNumber?: string }
): Promise<CancelOrderFlowResult> {
  return defaultOrderCancelService.cancelOrderWithRefund(order, reason, options);
}
