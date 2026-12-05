import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order } from '../types';
import {
  formatEarlyDuration,
  getDeliveredTimeFormatted,
  getEarlyDeliveryInfo,
  parseValidTimestampMs
} from './deliveryTimingHelper';

const BASE_PLACED_MS = Date.parse('2026-12-05T10:00:00.000Z');
const BASE_EXPECTED_MS = BASE_PLACED_MS + 45 * 60_000; // 10:45:00Z

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'de7a0e6c-a824-472b-8e28-18ac425083a6',
    customerName: 'Arjun Sen',
    phone: '9830011223',
    address: '42 Kasba Main Road',
    area: 'Kasba',
    pincode: '700042',
    items: [],
    itemTotal: 1200,
    deliveryFee: 0,
    handlingFee: 0,
    discount: 0,
    totalAmount: 1200,
    paymentMethod: 'upi',
    paymentStatus: 'paid',
    status: 'delivered',
    createdAt: new Date(BASE_PLACED_MS).toISOString(),
    placed_at: new Date(BASE_PLACED_MS).toISOString(),
    estimated_delivery_at: new Date(BASE_EXPECTED_MS).toISOString(),
    estimatedDeliveryTimestamp: BASE_EXPECTED_MS,
    ...overrides
  };
}

test('delivered 10 minutes before expected time returns Zomato/Blinkit-style message', () => {
  const deliveredMs = BASE_EXPECTED_MS - 10 * 60_000; // 10:35:00Z
  const order = makeOrder({
    status: 'delivered',
    delivered_at: new Date(deliveredMs).toISOString()
  });

  const info = getEarlyDeliveryInfo(order, deliveredMs + 60_000);
  assert.ok(info);
  assert.equal(info.kind, 'delivered');
  assert.equal(info.earlyMinutes, 10);
  assert.equal(info.durationLabel, '10 min');
  assert.equal(info.headline, 'Order delivered 10 min earlier');
  assert.match(info.subtitle, /^Delivered at .+ • Expected by .+$/);
});

test('prefers delivery.estimated_delivery_at and delivery.delivered_at when present', () => {
  const expectedMs = BASE_PLACED_MS + 60 * 60_000;
  const deliveredMs = expectedMs - 15 * 60_000;
  const order = makeOrder({
    status: 'out_for_delivery', // delivery record is authoritative when delivered
    estimated_delivery_at: undefined,
    estimatedDeliveryTimestamp: BASE_PLACED_MS + 30 * 60_000,
    delivered_at: undefined,
    delivery: {
      status: 'delivered',
      estimated_delivery_at: new Date(expectedMs).toISOString(),
      delivered_at: new Date(deliveredMs).toISOString()
    }
  });

  const info = getEarlyDeliveryInfo(order, deliveredMs + 60_000);
  assert.ok(info);
  assert.equal(info.kind, 'delivered');
  assert.equal(info.earlyMinutes, 15);
  assert.equal(info.headline, 'Order delivered 15 min earlier');
});

test('supports delivered timestamp from trackingEvents fallback', () => {
  const deliveredMs = BASE_EXPECTED_MS - 7 * 60_000;
  const order = makeOrder({
    status: 'delivered',
    delivered_at: undefined,
    deliveredAt: undefined,
    trackingEvents: [
      {
        id: 'evt-1',
        order_id: 'de7a0e6c-a824-472b-8e28-18ac425083a6',
        stage: 'delivered',
        title: 'Delivered',
        created_at: new Date(deliveredMs).toISOString()
      }
    ]
  });

  const info = getEarlyDeliveryInfo(order, deliveredMs + 60_000);
  assert.ok(info);
  assert.equal(info.earlyMinutes, 7);
  assert.equal(info.headline, 'Order delivered 7 min earlier');
});

test('reached early (near_destination with timestamp) returns early reached message', () => {
  const reachedMs = BASE_EXPECTED_MS - 12 * 60_000;
  const order = makeOrder({
    status: 'near_destination',
    near_destination_at: new Date(reachedMs).toISOString()
  });

  const info = getEarlyDeliveryInfo(order, reachedMs + 30_000);
  assert.ok(info);
  assert.equal(info.kind, 'reached');
  assert.equal(info.earlyMinutes, 12);
  assert.equal(info.headline, 'Delivery reached 12 min earlier');
  assert.match(info.subtitle, /^Reached at .+ • Expected by .+$/);
});

test('reached early (live near_destination without explicit near_destination_at) uses nowMs', () => {
  const nowMs = BASE_EXPECTED_MS - 8 * 60_000;
  const order = makeOrder({
    status: 'near_destination',
    near_destination_at: undefined
  });

  const info = getEarlyDeliveryInfo(order, nowMs);
  assert.ok(info);
  assert.equal(info.kind, 'reached');
  assert.equal(info.earlyMinutes, 8);
  assert.equal(info.headline, 'Delivery reached 8 min earlier');
});

test('formats >= 60 minutes early cleanly as hours and minutes', () => {
  assert.equal(formatEarlyDuration(60), '1 hr');
  assert.equal(formatEarlyDuration(75), '1 hr 15 min');
  assert.equal(formatEarlyDuration(1), '1 min');

  const expectedMs = BASE_PLACED_MS + 120 * 60_000;
  const deliveredMs = expectedMs - 65 * 60_000;
  const order = makeOrder({
    status: 'delivered',
    estimated_delivery_at: new Date(expectedMs).toISOString(),
    estimatedDeliveryTimestamp: expectedMs,
    delivered_at: new Date(deliveredMs).toISOString()
  });

  const info = getEarlyDeliveryInfo(order, deliveredMs + 60_000);
  assert.ok(info);
  assert.equal(info.headline, 'Order delivered 1 hr 5 min earlier');
});

test('returns null when delivered on time, < 1 min early, or late', () => {
  // Exactly on time
  assert.equal(
    getEarlyDeliveryInfo(makeOrder({ delivered_at: new Date(BASE_EXPECTED_MS).toISOString() })),
    null
  );
  // Only 45 seconds early (< 60s threshold)
  assert.equal(
    getEarlyDeliveryInfo(makeOrder({ delivered_at: new Date(BASE_EXPECTED_MS - 45_000).toISOString() })),
    null
  );
  // 8 minutes late
  assert.equal(
    getEarlyDeliveryInfo(makeOrder({ delivered_at: new Date(BASE_EXPECTED_MS + 8 * 60_000).toISOString() })),
    null
  );
});

test('returns null for in-progress, cancelled, failed, or missing-timestamp orders', () => {
  assert.equal(getEarlyDeliveryInfo(null), null);
  assert.equal(getEarlyDeliveryInfo(undefined), null);
  assert.equal(
    getEarlyDeliveryInfo(makeOrder({ status: 'out_for_delivery', delivered_at: undefined }), BASE_EXPECTED_MS - 15 * 60_000),
    null
  );
  assert.equal(
    getEarlyDeliveryInfo(makeOrder({ status: 'cancelled', delivered_at: new Date(BASE_EXPECTED_MS - 10 * 60_000).toISOString() })),
    null
  );
  assert.equal(
    getEarlyDeliveryInfo(makeOrder({ status: 'failed', delivered_at: new Date(BASE_EXPECTED_MS - 10 * 60_000).toISOString() })),
    null
  );
  // Delivered without any delivered_at timestamp must not fabricate early delivery from Date.now()
  assert.equal(
    getEarlyDeliveryInfo(makeOrder({ status: 'delivered', delivered_at: undefined, deliveredAt: undefined }), BASE_EXPECTED_MS - 10 * 60_000),
    null
  );
});

test('rejects synthetic fallback ETAs and corrupt timestamps', () => {
  // Old historical order delivered 2 days ago whose fallback estimatedDeliveryTimestamp was synthesized to Date.now() + 1h
  const nowMs = BASE_PLACED_MS + 48 * 60 * 60_000;
  const staleOrder = makeOrder({
    status: 'delivered',
    delivered_at: new Date(BASE_PLACED_MS + 40 * 60_000).toISOString(),
    estimated_delivery_at: undefined,
    estimatedDeliveryTimestamp: nowMs + 3_600_000
  });
  assert.equal(getEarlyDeliveryInfo(staleOrder, nowMs), null);

  // Same-day delivered order with no explicit ISO ETA and synthetic Date.now() + 60m fallback
  const sameDayNowMs = BASE_PLACED_MS + 90 * 60_000;
  const sameDaySynthetic = makeOrder({
    status: 'delivered',
    delivered_at: new Date(BASE_PLACED_MS + 50 * 60_000).toISOString(),
    estimated_delivery_at: undefined,
    estimatedDeliveryTimestamp: sameDayNowMs + 3_600_000
  });
  assert.equal(getEarlyDeliveryInfo(sameDaySynthetic, sameDayNowMs), null);

  // Impossible timestamp: delivered before placed_at
  const impossibleOrder = makeOrder({
    status: 'delivered',
    delivered_at: new Date(BASE_PLACED_MS - 5 * 60_000).toISOString()
  });
  assert.equal(getEarlyDeliveryInfo(impossibleOrder), null);
});

test('parseValidTimestampMs handles valid and malformed inputs safely', () => {
  assert.equal(parseValidTimestampMs(null), null);
  assert.equal(parseValidTimestampMs(''), null);
  assert.equal(parseValidTimestampMs('not-a-date'), null);
  assert.equal(parseValidTimestampMs(NaN), null);
  assert.equal(parseValidTimestampMs(-5), null);
  assert.equal(parseValidTimestampMs(BASE_EXPECTED_MS), BASE_EXPECTED_MS);
  assert.equal(parseValidTimestampMs(new Date(BASE_EXPECTED_MS).toISOString()), BASE_EXPECTED_MS);
});

test('getDeliveredTimeFormatted formats valid delivered timestamps and handles missing values', () => {
  const withTime = getDeliveredTimeFormatted(
    makeOrder({ delivered_at: new Date(BASE_EXPECTED_MS).toISOString() })
  );
  assert.ok(withTime && withTime.length > 0);
  assert.equal(
    getDeliveredTimeFormatted(makeOrder({ delivered_at: undefined, deliveredAt: undefined })),
    null
  );
  assert.equal(getDeliveredTimeFormatted(null), null);
});
