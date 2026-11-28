import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_KNOWN_LOGIN_IPS,
  buildKnownLoginIpDocId,
  evaluateNewIpLoginAlert,
  normalizeLoginIp,
  resolveOrderAdminEmails,
  resolveResendSandboxFallbackEmail
} from "./securityEmailPolicy.ts";

test("normalizeLoginIp normalizes IPv4, IPv4-mapped IPv6, IPv6 case, ports, and rejects invalid input", () => {
  assert.equal(normalizeLoginIp("203.0.113.10"), "203.0.113.10");
  assert.equal(normalizeLoginIp("::ffff:203.0.113.10"), "203.0.113.10");
  assert.equal(normalizeLoginIp("::FFFF:198.51.100.7"), "198.51.100.7");
  assert.equal(normalizeLoginIp("203.0.113.10:51234"), "203.0.113.10");
  assert.equal(normalizeLoginIp("[2401:4900:8829:D1CB::1]:443"), "2401:4900:8829:d1cb::1");
  assert.equal(normalizeLoginIp("  203.0.113.10 , 10.0.0.1 "), "203.0.113.10");
  assert.equal(normalizeLoginIp(""), "");
  assert.equal(normalizeLoginIp("unknown"), "");
  assert.equal(normalizeLoginIp("not-an-ip!!"), "");
});

test("buildKnownLoginIpDocId produces deterministic Firestore-rule-safe IDs without raw email PII", () => {
  const docA = buildKnownLoginIpDocId("Customer@SmartRun.in");
  const docB = buildKnownLoginIpDocId("  customer@smartrun.in ");
  assert.equal(docA, docB);
  assert.match(docA, /^[a-zA-Z0-9_\-]+$/);
  assert.ok(docA.length <= 128);
  assert.equal(docA.includes("@"), false);
  assert.equal(docA.includes("smartrun"), false);
});

test("evaluateNewIpLoginAlert triggers alert only on unseen IP addresses and skips known IPs", () => {
  // 1. Existing user with empty history logs in from IP A -> unseen IP triggers alert & gets stored
  const first = evaluateNewIpLoginAlert({
    ip: "::ffff:203.0.113.10",
    knownIps: [],
    isNewAccount: false
  });
  assert.equal(first.shouldSendSecurityAlert, true);
  assert.equal(first.isNewIp, true);
  assert.equal(first.reason, "new_ip");
  assert.deepEqual(first.updatedKnownIps, ["203.0.113.10"]);

  // 2. Same user logs in again from IP A -> recognized IP skips alert
  const repeatSameIp = evaluateNewIpLoginAlert({
    ip: "203.0.113.10",
    knownIps: first.updatedKnownIps,
    isNewAccount: false
  });
  assert.equal(repeatSameIp.shouldSendSecurityAlert, false);
  assert.equal(repeatSameIp.isNewIp, false);
  assert.equal(repeatSameIp.reason, "known_ip");
  assert.deepEqual(repeatSameIp.updatedKnownIps, ["203.0.113.10"]);

  // 3. Same user switches network and logs in from IP B -> new IP triggers alert & appends IP B
  const newNetwork = evaluateNewIpLoginAlert({
    ip: "198.51.100.42",
    knownIps: repeatSameIp.updatedKnownIps,
    isNewAccount: false
  });
  assert.equal(newNetwork.shouldSendSecurityAlert, true);
  assert.equal(newNetwork.isNewIp, true);
  assert.equal(newNetwork.reason, "new_ip");
  assert.deepEqual(newNetwork.updatedKnownIps, ["203.0.113.10", "198.51.100.42"]);

  // 4. Returning to IP A later does NOT re-trigger alert because IP A is already in past history
  const returnToA = evaluateNewIpLoginAlert({
    ip: "203.0.113.10",
    knownIps: newNetwork.updatedKnownIps,
    isNewAccount: false
  });
  assert.equal(returnToA.shouldSendSecurityAlert, false);
  assert.equal(returnToA.reason, "known_ip");
  // LRU order moves 203.0.113.10 to most recent
  assert.deepEqual(returnToA.updatedKnownIps, ["198.51.100.42", "203.0.113.10"]);
});

test("evaluateNewIpLoginAlert records baseline IP on brand-new signup without sending login alert", () => {
  const signup = evaluateNewIpLoginAlert({
    ip: "203.0.113.55",
    knownIps: [],
    isNewAccount: true
  });
  assert.equal(signup.shouldSendSecurityAlert, false);
  assert.equal(signup.reason, "new_account_baseline");
  assert.deepEqual(signup.updatedKnownIps, ["203.0.113.55"]);

  // Next login from same IP skips alert
  const secondLoginSameIp = evaluateNewIpLoginAlert({
    ip: "203.0.113.55",
    knownIps: signup.updatedKnownIps,
    isNewAccount: false
  });
  assert.equal(secondLoginSameIp.shouldSendSecurityAlert, false);
  assert.equal(secondLoginSameIp.reason, "known_ip");

  // Login from different IP triggers alert
  const thirdLoginNewIp = evaluateNewIpLoginAlert({
    ip: "198.51.100.99",
    knownIps: secondLoginSameIp.updatedKnownIps,
    isNewAccount: false
  });
  assert.equal(thirdLoginNewIp.shouldSendSecurityAlert, true);
  assert.equal(thirdLoginNewIp.reason, "new_ip");
});

test("evaluateNewIpLoginAlert caps known IP history and safely handles missing IP", () => {
  const fullHistory = Array.from({ length: MAX_KNOWN_LOGIN_IPS }, (_, i) => `192.0.2.${i + 1}`);
  const added = evaluateNewIpLoginAlert({
    ip: "198.51.100.200",
    knownIps: fullHistory,
    isNewAccount: false
  });
  assert.equal(added.shouldSendSecurityAlert, true);
  assert.equal(added.updatedKnownIps.length, MAX_KNOWN_LOGIN_IPS);
  assert.equal(added.updatedKnownIps[0], "192.0.2.2");
  assert.equal(added.updatedKnownIps[added.updatedKnownIps.length - 1], "198.51.100.200");

  const blank = evaluateNewIpLoginAlert({
    ip: "",
    knownIps: ["203.0.113.10"],
    isNewAccount: false
  });
  assert.equal(blank.shouldSendSecurityAlert, false);
  assert.equal(blank.reason, "unknown_ip");
  assert.deepEqual(blank.updatedKnownIps, ["203.0.113.10"]);
});

test("resolveOrderAdminEmails prioritizes ORDER_ADMIN_EMAIL env over ADMIN_EMAILS and never hardcodes defaults", () => {
  assert.deepEqual(resolveOrderAdminEmails({}), []);

  assert.deepEqual(
    resolveOrderAdminEmails({
      ORDER_ADMIN_EMAIL: "giriraj@smartrun.in",
      ADMIN_EMAILS: "other@example.com"
    }),
    ["giriraj@smartrun.in"]
  );

  assert.deepEqual(
    resolveOrderAdminEmails({
      ORDER_ADMIN_EMAIL: "Giriraj@SmartRun.in",
      ORDER_ADMIN_EMAILS: "giriraj@smartrun.in, ops@smartrun.in, invalid-email"
    }),
    ["giriraj@smartrun.in", "ops@smartrun.in"]
  );

  assert.deepEqual(
    resolveOrderAdminEmails({
      ADMIN_EMAILS: "fallback1@smartrun.in, fallback2@smartrun.in"
    }),
    ["fallback1@smartrun.in", "fallback2@smartrun.in"]
  );

  assert.equal(resolveResendSandboxFallbackEmail({}), null);
  assert.equal(
    resolveResendSandboxFallbackEmail({ RESEND_SANDBOX_FALLBACK_EMAIL: "sandbox@smartrun.in" }),
    "sandbox@smartrun.in"
  );
});

test("static security guardrail: zero hardcoded personal admin recipient emails in email dispatch files", () => {
  const rootDir = path.resolve(import.meta.dirname, "../..");
  const serverSource = fs.readFileSync(path.join(rootDir, "server.ts"), "utf8");
  const emailServiceSource = fs.readFileSync(path.join(rootDir, "src/services/emailService.ts"), "utf8");

  for (const forbidden of ["mdhassan1738@gmail.com", "gauravgiri123344@gmail.com", "noorpos.alerts@gmail.com"]) {
    assert.equal(
      serverSource.includes(forbidden),
      false,
      `server.ts must not contain hardcoded email ${forbidden}`
    );
    assert.equal(
      emailServiceSource.includes(forbidden),
      false,
      `src/services/emailService.ts must not contain hardcoded email ${forbidden}`
    );
  }
});
