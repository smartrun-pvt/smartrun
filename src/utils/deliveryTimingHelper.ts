import type { Order } from '../types';

export type EarlyDeliveryKind = 'delivered' | 'reached';

export interface EarlyDeliveryInfo {
  kind: EarlyDeliveryKind;
  earlyMinutes: number;
  durationLabel: string;
  headline: string;
  subtitle: string;
  actualTimeMs: number;
  expectedTimeMs: number;
  actualTimeFormatted: string;
  expectedTimeFormatted: string;
}

const MIN_EARLY_MS = 60_000; // Must be at least 1 full minute early
const MAX_EARLY_MINUTES = 180; // Reject corrupt/synthetic multi-hour skew (> 3 hours early)
const MAX_EXPECTED_WINDOW_MS = 12 * 60 * 60 * 1000; // Express ETA cannot exceed 12h after order placement

/**
 * Safely parse an ISO string, Date, or numeric epoch (ms) into epoch milliseconds.
 * Rejects NaN, non-positive values, and non-finite inputs.
 */
export function parseValidTimestampMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{10,13}$/.test(trimmed)) {
      const num = Number(trimmed);
      if (!Number.isFinite(num) || num <= 0) return null;
      return trimmed.length === 10 ? num * 1000 : num;
    }
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  return null;
}

/**
 * Format early duration concisely in Zomato/Blinkit/Zepto style:
 * e.g. "10 min", "1 min", "1 hr", "1 hr 15 min".
 */
export function formatEarlyDuration(earlyMinutes: number): string {
  const safeMins = Math.max(1, Math.round(earlyMinutes));
  if (safeMins < 60) {
    return `${safeMins} min`;
  }
  const hours = Math.floor(safeMins / 60);
  const remMins = safeMins % 60;
  if (remMins === 0) {
    return `${hours} hr`;
  }
  return `${hours} hr ${remMins} min`;
}

/**
 * Format an epoch timestamp as a short readable time (e.g. "4:20 PM").
 */
export function formatShortClockTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return '';
  }
}

function getPlacedTimestampMs(order: Order): number | null {
  return (
    parseValidTimestampMs(order.placed_at) ??
    parseValidTimestampMs(order.placedAt) ??
    parseValidTimestampMs(order.createdAt)
  );
}

function getExpectedDeliveryTimestampMs(order: Order, placedMs: number | null): number | null {
  const anyOrder = order as Record<string, any>;
  const explicitIsoMs =
    parseValidTimestampMs(order.delivery?.estimated_delivery_at) ??
    parseValidTimestampMs(order.estimated_delivery_at) ??
    parseValidTimestampMs(anyOrder.estimatedDeliveryAt);

  if (explicitIsoMs !== null) {
    if (placedMs !== null) {
      if (explicitIsoMs <= placedMs) return null;
      if (explicitIsoMs - placedMs > MAX_EXPECTED_WINDOW_MS) return null;
    }
    return explicitIsoMs;
  }

  const numericEtaMs =
    parseValidTimestampMs(order.estimatedDeliveryTimestamp) ??
    parseValidTimestampMs(anyOrder.estimated_delivery_timestamp);

  if (numericEtaMs === null) return null;

  if (placedMs !== null) {
    if (numericEtaMs <= placedMs) return null;
    // Guard against synthetic Date.now() + 60m fallback applied to older historical orders
    if (numericEtaMs - placedMs > MAX_EXPECTED_WINDOW_MS) return null;
  }

  return numericEtaMs;
}

function getTrackingEventTimestampMs(order: Order, stages: string[]): number | null {
  if (!Array.isArray(order.trackingEvents) || order.trackingEvents.length === 0) {
    return null;
  }
  const normalizedStages = new Set(stages.map((s) => s.toLowerCase()));
  for (let i = order.trackingEvents.length - 1; i >= 0; i--) {
    const evt = order.trackingEvents[i];
    const stage = typeof evt?.stage === 'string' ? evt.stage.trim().toLowerCase() : '';
    if (normalizedStages.has(stage)) {
      const parsed = parseValidTimestampMs(evt?.created_at);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

function getDeliveredTimestampMs(order: Order): number | null {
  return (
    parseValidTimestampMs(order.delivered_at) ??
    parseValidTimestampMs(order.deliveredAt) ??
    parseValidTimestampMs(order.delivery?.delivered_at) ??
    getTrackingEventTimestampMs(order, ['delivered'])
  );
}

/**
 * Return formatted delivered clock time (e.g. "4:20 pm") if a valid delivered
 * timestamp exists on the order, or null otherwise.
 */
export function getDeliveredTimeFormatted(order: Order | null | undefined): string | null {
  if (!order || typeof order !== 'object') return null;
  const ms = getDeliveredTimestampMs(order);
  if (ms === null) return null;
  const formatted = formatShortClockTime(ms);
  return formatted || null;
}

function getReachedTimestampMs(order: Order, nowMs: number): number | null {
  const anyOrder = order as Record<string, any>;
  const anyDelivery = (order.delivery || {}) as Record<string, any>;

  return (
    parseValidTimestampMs(anyOrder.reached_at) ??
    parseValidTimestampMs(anyOrder.arrived_at) ??
    parseValidTimestampMs(anyDelivery.reached_at) ??
    parseValidTimestampMs(anyDelivery.arrived_at) ??
    parseValidTimestampMs(order.near_destination_at) ??
    parseValidTimestampMs(order.nearDestinationAt) ??
    parseValidTimestampMs(order.delivery?.near_destination_at) ??
    getTrackingEventTimestampMs(order, ['reached', 'arrived', 'near_destination']) ??
    (Number.isFinite(nowMs) && nowMs > 0 ? nowMs : null)
  );
}

/**
 * Compute Zomato/Blinkit/Zepto-style early arrival or early delivery details.
 * Returns null if the order is not yet reached/delivered, was cancelled/failed,
 * arrived on time or late, or lacks valid expected/actual timestamps.
 */
export function getEarlyDeliveryInfo(
  order: Order | null | undefined,
  nowMs: number = Date.now()
): EarlyDeliveryInfo | null {
  if (!order || typeof order !== 'object') return null;

  const orderStatus = String(order.status || '').trim().toLowerCase();
  const deliveryStatus = String(order.delivery?.status || '').trim().toLowerCase();

  if (
    orderStatus === 'cancelled' ||
    orderStatus === 'failed' ||
    deliveryStatus === 'failed' ||
    deliveryStatus === 'returned'
  ) {
    return null;
  }

  const isDelivered = orderStatus === 'delivered' || deliveryStatus === 'delivered';
  const isReached =
    !isDelivered &&
    (orderStatus === 'near_destination' ||
      orderStatus === 'reached' ||
      orderStatus === 'arrived' ||
      deliveryStatus === 'near_destination' ||
      deliveryStatus === 'reached' ||
      deliveryStatus === 'arrived');

  if (!isDelivered && !isReached) return null;

  const placedMs = getPlacedTimestampMs(order);
  const expectedTimeMs = getExpectedDeliveryTimestampMs(order, placedMs);
  if (expectedTimeMs === null) return null;

  const actualTimeMs = isDelivered
    ? getDeliveredTimestampMs(order)
    : getReachedTimestampMs(order, nowMs);

  if (actualTimeMs === null) return null;

  // Reject impossible timestamps where delivery happened before order placement
  if (placedMs !== null && actualTimeMs < placedMs) {
    return null;
  }

  // If no explicit ISO estimated_delivery_at was stored on a delivered order,
  // guard against supabaseService's synthetic `Date.now() + 60m` fallback when
  // viewing an order delivered earlier in the same day.
  const hasExplicitExpectedIso = Boolean(
    parseValidTimestampMs(order.delivery?.estimated_delivery_at) ??
      parseValidTimestampMs(order.estimated_delivery_at) ??
      parseValidTimestampMs((order as Record<string, any>).estimatedDeliveryAt)
  );
  if (
    isDelivered &&
    !hasExplicitExpectedIso &&
    Number.isFinite(nowMs) &&
    actualTimeMs < nowMs - 2 * 60_000 &&
    Math.abs(expectedTimeMs - (nowMs + 3_600_000)) < 120_000
  ) {
    return null;
  }

  const diffMs = expectedTimeMs - actualTimeMs;
  if (diffMs < MIN_EARLY_MS) {
    return null;
  }

  const earlyMinutes = Math.round(diffMs / 60_000);
  if (earlyMinutes < 1 || earlyMinutes > MAX_EARLY_MINUTES) {
    return null;
  }

  const durationLabel = formatEarlyDuration(earlyMinutes);
  const kind: EarlyDeliveryKind = isDelivered ? 'delivered' : 'reached';
  const actualTimeFormatted = formatShortClockTime(actualTimeMs);
  const expectedTimeFormatted = formatShortClockTime(expectedTimeMs);

  const headline =
    kind === 'delivered'
      ? `Order delivered ${durationLabel} earlier`
      : `Delivery reached ${durationLabel} earlier`;

  const subtitle =
    actualTimeFormatted && expectedTimeFormatted
      ? kind === 'delivered'
        ? `Delivered at ${actualTimeFormatted} • Expected by ${expectedTimeFormatted}`
        : `Reached at ${actualTimeFormatted} • Expected by ${expectedTimeFormatted}`
      : kind === 'delivered'
        ? 'Arrived ahead of expected delivery time'
        : 'Partner arrived ahead of expected delivery time';

  return {
    kind,
    earlyMinutes,
    durationLabel,
    headline,
    subtitle,
    actualTimeMs,
    expectedTimeMs,
    actualTimeFormatted,
    expectedTimeFormatted
  };
}
