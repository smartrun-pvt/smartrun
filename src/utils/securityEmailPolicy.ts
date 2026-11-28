import crypto from "node:crypto";

export const MAX_KNOWN_LOGIN_IPS = 100;

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normalizes a client IP address for reliable equality comparison across
 * IPv4, IPv4-mapped IPv6 (::ffff:x.x.x.x), bracketed IPv6, and whitespace.
 * Returns "" when no usable IP is present.
 */
export function normalizeLoginIp(rawIp: string | null | undefined): string {
  if (!rawIp || typeof rawIp !== "string") return "";
  let ip = rawIp.trim();
  if (!ip) return "";

  // Take first entry if a comma-separated list slipped through
  if (ip.includes(",")) {
    ip = ip.split(",")[0].trim();
  }

  // Strip surrounding brackets on IPv6 (e.g. "[2001:db8::1]:443")
  if (ip.startsWith("[")) {
    const closeIdx = ip.indexOf("]");
    if (closeIdx > 1) {
      ip = ip.slice(1, closeIdx);
    }
  }

  // Strip IPv4-mapped IPv6 prefix (case-insensitive)
  if (/^::ffff:/i.test(ip)) {
    ip = ip.slice(7);
  }

  // Strip IPv4 :port suffix (e.g. "203.0.113.10:54321")
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(":")[0];
  }

  ip = ip.trim().toLowerCase();

  if (!ip || ip === "unknown" || ip === "protected" || ip.length > 64) {
    return "";
  }

  // Allow only valid IP characters (hex digits, dots, colons)
  if (!/^[0-9a-f.:]+$/.test(ip)) {
    return "";
  }

  return ip;
}

/**
 * Builds a Firestore-rule-safe document ID (matches ^[a-zA-Z0-9_\-]+$, <= 128 chars)
 * keyed deterministically by the user's normalized email without placing raw PII in doc paths.
 */
export function buildKnownLoginIpDocId(email: string): string {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const digest = crypto.createHash("sha256").update(`smartrun-login-ip:${cleanEmail}`).digest("hex").slice(0, 32);
  return `iphist_${digest}`;
}

export interface NewIpAlertEvaluation {
  normalizedIp: string;
  isNewIp: boolean;
  shouldSendSecurityAlert: boolean;
  updatedKnownIps: string[];
  reason: "new_account_baseline" | "unknown_ip" | "known_ip" | "new_ip";
}

/**
 * Core policy for login security alert emails:
 * - Sends a security alert email ONLY when the user logs in from an IP address
 *   that has never been seen for their account in the past.
 * - Brand-new account registrations record their initial IP as a known baseline
 *   without triggering a login security alert (they receive the Welcome Email).
 * - Deduplicates and caps stored IPs at MAX_KNOWN_LOGIN_IPS using LRU ordering.
 */
export function evaluateNewIpLoginAlert(params: {
  ip: string | null | undefined;
  knownIps: Iterable<string>;
  isNewAccount?: boolean;
  maxKnownIps?: number;
}): NewIpAlertEvaluation {
  const cap = Math.max(1, params.maxKnownIps ?? MAX_KNOWN_LOGIN_IPS);

  // Normalize & deduplicate existing history while preserving order (oldest -> newest)
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const entry of params.knownIps || []) {
    const norm = normalizeLoginIp(entry);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      deduped.push(norm);
    }
  }
  const trimmedHistory = deduped.length > cap ? deduped.slice(deduped.length - cap) : deduped;
  const historySet = new Set(trimmedHistory);

  const normalizedIp = normalizeLoginIp(params.ip);
  if (!normalizedIp) {
    return {
      normalizedIp: "",
      isNewIp: false,
      shouldSendSecurityAlert: false,
      updatedKnownIps: trimmedHistory,
      reason: "unknown_ip"
    };
  }

  if (historySet.has(normalizedIp)) {
    // Move recognized IP to the most-recent slot (LRU refresh) without alerting
    const refreshed = trimmedHistory.filter((existing) => existing !== normalizedIp);
    refreshed.push(normalizedIp);
    return {
      normalizedIp,
      isNewIp: false,
      shouldSendSecurityAlert: false,
      updatedKnownIps: refreshed,
      reason: "known_ip"
    };
  }

  const nextKnown = [...trimmedHistory, normalizedIp];
  const cappedNext = nextKnown.length > cap ? nextKnown.slice(nextKnown.length - cap) : nextKnown;

  if (params.isNewAccount === true) {
    return {
      normalizedIp,
      isNewIp: true,
      shouldSendSecurityAlert: false,
      updatedKnownIps: cappedNext,
      reason: "new_account_baseline"
    };
  }

  return {
    normalizedIp,
    isNewIp: true,
    shouldSendSecurityAlert: true,
    updatedKnownIps: cappedNext,
    reason: "new_ip"
  };
}

function parseEmailList(rawValue: string | null | undefined): string[] {
  if (!rawValue || typeof rawValue !== "string") return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of rawValue.split(",")) {
    const clean = part.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
    if (clean && SIMPLE_EMAIL_REGEX.test(clean) && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

/**
 * Resolves the designated order admin alert recipient(s) strictly from environment
 * configuration (never hardcoded personal emails).
 *
 * Priority:
 *  1. ORDER_ADMIN_EMAIL / ORDER_ADMIN_EMAILS (dedicated order inbox, e.g. giriraj@smartrun.in)
 *  2. ADMIN_EMAILS / ADMIN_EMAIL (general admin fallback if order-specific env is unset)
 *  3. [] when unconfigured
 */
export function resolveOrderAdminEmails(env: Record<string, string | undefined>): string[] {
  const dedicated = [
    ...parseEmailList(env.ORDER_ADMIN_EMAIL),
    ...parseEmailList(env.ORDER_ADMIN_EMAILS)
  ];
  if (dedicated.length > 0) {
    return Array.from(new Set(dedicated));
  }

  const general = [
    ...parseEmailList(env.ADMIN_EMAILS),
    ...parseEmailList(env.ADMIN_EMAIL)
  ];
  return Array.from(new Set(general));
}

/**
 * Resolves an optional Resend sandbox fallback recipient strictly from env.
 * Returns null if unset (zero hardcoded personal fallback emails).
 */
export function resolveResendSandboxFallbackEmail(env: Record<string, string | undefined>): string | null {
  const list = parseEmailList(env.RESEND_SANDBOX_FALLBACK_EMAIL);
  return list.length > 0 ? list[0] : null;
}
