import test from "node:test";
import assert from "node:assert/strict";
import {
  AuditAlertTracker,
  buildAuditLogRow,
  createAuditLogger,
  decodeAuditCursor,
  encodeAuditCursor,
  maskEmailToFirst2,
  maskPhoneToLast2,
  parseAuditLogQuery,
  redactAuditValue,
} from "./auditLogHelper";

test("redaction strips all secret keys and masks phone numbers and emails recursively", () => {
  const secretPayload = {
    otp: "491827",
    password: "SuperSecretPassword!",
    token: "tok_live_abc123",
    access_token: "acc_999",
    refresh_token: "ref_888",
    secret: "shhh_secret",
    signature: "hmac_sig_deadbeef",
    authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sigvalue123",
    card: "4111111111111111",
    cvv: "789",
    upi: "customer@okaxis",
    firebaseIdToken: "eyJhbGciOiJSUzI1NiJ9.eyJwaG9uZSI6Iis5MTk4NzY1NDMyMTAifQ.signature123",
    razorpay_signature: "rzp_sig_xyz",
    phone: "+91 9876543210",
    customer_phone: "9830012345",
    email: "subhajit.das@example.com",
    nested: {
      otpCode: "112233",
      refreshToken: "nested_refresh",
      mobile: "8777400280",
      receiver_email: "buyer@smartrun.in",
      note: "Contact buyer@smartrun.in or +91 9876543210 with Bearer secret_token_123",
      amount: 1450,
    },
    items: [
      {
        productId: "prod-1",
        price: 500,
        cardNumber: "5555444433332222",
      },
    ],
  };

  const row = buildAuditLogRow(
    {
      headers: {
        "user-agent": "SmartRunTest/1.0",
        "x-request-id": "req-audit-test-1",
      },
    },
    {
      actorType: "customer",
      actorId: "+919876543210",
      action: "auth.phone_login",
      entityType: "user",
      entityId: "subhajit.das@example.com",
      before: secretPayload,
      after: { phone: "9876543210", email: "alice@company.org", status: "active" },
      outcome: "success",
      severity: "info",
      metadata: {
        firebaseIdToken: "raw_firebase_token",
        upi: "pay@ybl",
        contact_phone: "9123456789",
      },
    },
    () => "203.0.113.42"
  );

  const serialized = JSON.stringify(row);

  // Zero secret values or stripped keys appear anywhere in stored row
  for (const forbidden of [
    "491827",
    "SuperSecretPassword!",
    "tok_live_abc123",
    "acc_999",
    "ref_888",
    "shhh_secret",
    "hmac_sig_deadbeef",
    "4111111111111111",
    "789",
    "customer@okaxis",
    "rzp_sig_xyz",
    "112233",
    "nested_refresh",
    "5555444433332222",
    "raw_firebase_token",
    "pay@ybl",
    "secret_token_123",
    // Zero full phone numbers
    "9876543210",
    "9830012345",
    "8777400280",
    "9123456789",
    // Zero full email addresses
    "subhajit.das@example.com",
    "buyer@smartrun.in",
    "alice@company.org",
  ]) {
    assert.equal(
      serialized.includes(forbidden),
      false,
      `Stored audit row must never contain sensitive value: ${forbidden}`
    );
  }

  // Secret keys themselves are stripped
  const beforeObj = row.before as Record<string, any>;
  for (const strippedKey of [
    "otp",
    "password",
    "token",
    "access_token",
    "refresh_token",
    "secret",
    "signature",
    "authorization",
    "card",
    "cvv",
    "upi",
    "firebaseIdToken",
    "razorpay_signature",
  ]) {
    assert.equal(strippedKey in beforeObj, false, `Key ${strippedKey} must be stripped`);
  }

  // Phone masked to last 2 digits
  assert.equal(maskPhoneToLast2("9876543210"), "********10");
  assert.ok(String(beforeObj.phone).endsWith("10"));
  assert.ok(String(beforeObj.customer_phone).endsWith("45"));
  assert.ok(String(row.actor_id).endsWith("10"));

  // Email masked to first 2 characters
  assert.equal(maskEmailToFirst2("subhajit.das@example.com"), "su***@***");
  assert.equal(maskEmailToFirst2("p9876543210@girirajpower.internal"), "p***@***");
  assert.equal(beforeObj.email, "su***@***");
  assert.equal(row.entity_id, "su***@***");

  // Non-sensitive fields preserved
  assert.equal(beforeObj.nested.amount, 1450);
  assert.equal(beforeObj.items[0].productId, "prod-1");
  assert.equal(row.ip, "203.0.113.42");
  assert.equal(row.request_id, "req-audit-test-1");
});

test("writeAuditLog never throws even when insertRow, sendAlert, resolveIp, or payload serialization fail", async () => {
  const circular: Record<string, any> = { safe: "ok" };
  circular.self = circular;

  let insertCalled = false;
  let alertCalled = false;

  const throwingLogger = createAuditLogger({
    resolveIp: () => {
      throw new Error("IP resolver exploded");
    },
    insertRow: () => {
      insertCalled = true;
      return Promise.reject(new Error("Supabase connection refused"));
    },
    sendAlert: () => {
      alertCalled = true;
      return Promise.reject(new Error("Resend API down"));
    },
  });

  // Synchronous throw inside insertRow
  const syncThrowingLogger = createAuditLogger({
    resolveIp: () => "198.51.100.9",
    insertRow: () => {
      throw new Error("Synchronous DB error");
    },
    sendAlert: () => {
      throw new Error("Synchronous alert error");
    },
  });

  assert.doesNotThrow(() => {
    throwingLogger(undefined as any, {
      actorType: "webhook",
      action: "payment.webhook",
      outcome: "failure",
      severity: "critical",
      before: circular,
      metadata: { circular },
    });
  });

  assert.doesNotThrow(() => {
    syncThrowingLogger(null, {
      actorType: "webhook",
      action: "payment.webhook",
      outcome: "failure",
      severity: "critical",
    });
  });

  // Allow microtasks to settle without producing unhandledRejection
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(insertCalled, true);
  assert.equal(alertCalled, true);

  // Verify circular object redaction returns safely
  const safeRedacted = redactAuditValue(circular) as Record<string, unknown>;
  assert.equal(safeRedacted.safe, "ok");
  assert.equal(safeRedacted.self, "[Circular]");
});

test("AuditAlertTracker enforces 5+ failed logins/IP/10m, 3+ refunds/1h, webhook failure, and 30m cooldown per alert type", () => {
  const tracker = new AuditAlertTracker();
  const baseTime = 1_700_000_000_000;

  const makeRow = (overrides: Partial<ReturnType<typeof buildAuditLogRow>>) =>
    ({
      ...buildAuditLogRow(
        { headers: {} },
        { actorType: "customer", action: "auth.login", outcome: "failure" },
        () => "198.51.100.77"
      ),
      ...overrides,
    });

  // 4 failed logins -> no alert yet
  for (let i = 0; i < 4; i++) {
    assert.equal(tracker.evaluate(makeRow({}), baseTime + i * 1000), null);
  }
  // 5th failed login within 10 min -> triggers alert
  const loginAlert = tracker.evaluate(makeRow({}), baseTime + 5000);
  assert.ok(loginAlert);
  assert.equal(loginAlert.type, "failed_login_burst");

  // 6th failed login within 30 min cooldown -> suppressed
  assert.equal(tracker.evaluate(makeRow({}), baseTime + 10_000), null);

  // Different alert type (webhook signature failure) is NOT blocked by failed_login_burst cooldown
  const webhookAlert = tracker.evaluate(
    makeRow({ action: "payment.webhook", outcome: "failure", severity: "critical" }),
    baseTime + 12_000
  );
  assert.ok(webhookAlert);
  assert.equal(webhookAlert.type, "webhook_signature_failure");

  // Second webhook failure within 30 min -> suppressed
  assert.equal(
    tracker.evaluate(
      makeRow({ action: "payment.webhook", outcome: "failure", severity: "critical" }),
      baseTime + 20_000
    ),
    null
  );

  // 3 refunds in 1 hour -> triggers on 3rd
  assert.equal(tracker.evaluate(makeRow({ action: "payment.refund", outcome: "success" }), baseTime + 30_000), null);
  assert.equal(tracker.evaluate(makeRow({ action: "payment.refund", outcome: "success" }), baseTime + 40_000), null);
  const refundAlert = tracker.evaluate(
    makeRow({ action: "payment.refund", outcome: "success" }),
    baseTime + 50_000
  );
  assert.ok(refundAlert);
  assert.equal(refundAlert.type, "refund_burst");

  // After 30+ minutes, webhook alert cooldown expires and fires again
  const webhookAlertAfterCooldown = tracker.evaluate(
    makeRow({ action: "payment.webhook", outcome: "failure", severity: "critical" }),
    baseTime + 31 * 60 * 1000
  );
  assert.ok(webhookAlertAfterCooldown);
  assert.equal(webhookAlertAfterCooldown.type, "webhook_signature_failure");
});

test("parseAuditLogQuery caps limit at 200 and validates cursor & filters safely", () => {
  const validUuid = "de7a0e6c-a824-472b-8e28-18ac425083a6";
  const cursor = encodeAuditCursor("2026-11-28T12:00:00.000Z", validUuid);
  assert.deepEqual(decodeAuditCursor(cursor), {
    created_at: "2026-11-28T12:00:00.000Z",
    id: validUuid,
  });

  const parsed = parseAuditLogQuery({
    actor_id: validUuid,
    action: "payment.refund",
    severity: "warn",
    limit: "999",
    cursor,
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.params.limit, 200);
    assert.equal(parsed.params.severity, "warn");
    assert.equal(parsed.params.cursor?.id, validUuid);
  }

  // Rejects forged/injected cursor UUID
  const maliciousCursor = encodeAuditCursor("2026-11-28T12:00:00.000Z", "1,id.neq.0");
  assert.equal(decodeAuditCursor(maliciousCursor), null);
  const badParsed = parseAuditLogQuery({ cursor: maliciousCursor });
  assert.equal(badParsed.ok, false);
});
