import crypto from "node:crypto";

export type AuditOutcome = "success" | "failure" | "denied" | string;
export type AuditSeverity = "info" | "warn" | "error" | "critical";
export type AuditActorType = "customer" | "admin" | "system" | "webhook" | "rider" | "anonymous" | string;

export interface AuditLogInput {
  actorType: AuditActorType;
  actorId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  outcome?: AuditOutcome;
  severity?: AuditSeverity;
  metadata?: Record<string, unknown> | null;
}

export interface AuditLogRow {
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  outcome: string;
  severity: AuditSeverity;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  metadata: Record<string, unknown>;
}

export interface AuditRequestLike {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  path?: string;
  originalUrl?: string;
  method?: string;
  socket?: { remoteAddress?: string };
}

export type AuditAlertType =
  | "failed_login_burst"
  | "refund_burst"
  | "webhook_signature_failure";

export interface AuditAlertEvent {
  type: AuditAlertType;
  subject: string;
  summary: string;
  details: Record<string, unknown>;
}

export interface AuditLogQueryParams {
  actor_id?: string;
  entity_id?: string;
  action?: string;
  from?: string;
  to?: string;
  severity?: AuditSeverity;
  limit: number;
  cursor?: { created_at: string; id: string } | null;
}

const MAX_DEPTH = 8;
const MAX_ARRAY_LENGTH = 50;
const MAX_STRING_LENGTH = 1000;
const MAX_TRACKED_LOGIN_IPS = 2000;

const SECRET_EXACT_NORMALIZED = new Set([
  "otp",
  "otpcode",
  "otphash",
  "emailotp",
  "phoneotp",
  "password",
  "passwd",
  "newpassword",
  "oldpassword",
  "currentpassword",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "firebaseidtoken",
  "sessiontoken",
  "challengetoken",
  "secret",
  "apisecret",
  "clientsecret",
  "webhooksecret",
  "keysecret",
  "signature",
  "razorpaysignature",
  "xrazorpaysignature",
  "authorization",
  "xapikey",
  "xadminkey",
  "xridertoken",
  "cookie",
  "setcookie",
  "card",
  "cardnumber",
  "cardnum",
  "cvv",
  "cvc",
  "upi",
  "upiid",
  "vpa",
  "publickey",
  "privatekey",
]);

const SECRET_WORD_RE =
  /(?:^|[^a-z0-9])(otp|password|passwd|token|secret|signature|authorization|card|cvv|cvc|upi)(?:[^a-z0-9]|$)/i;

const PHONE_KEY_RE = /(phone|mobile|whatsapp|contact_?number|tel)/i;
const EMAIL_KEY_RE = /(email|e_?mail)/i;

const EMAIL_IN_TEXT_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const BEARER_IN_TEXT_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_IN_TEXT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
// Match Indian 10-digit mobile numbers (+91/91/0 optional) and international E.164 phones without mangling UUIDs or ISO dates
const PHONE_IN_TEXT_RE =
  /(?<!\w)(?:\+91[\s-]?|91[\s-])?[6-9]\d{4}[\s-]?\d{5}(?!\w)|\+\d{1,3}[\s-]?\d{3,5}[\s-]?\d{4,6}(?!\w)/g;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_SEVERITIES = new Set<AuditSeverity>(["info", "warn", "error", "critical"]);

export function isSecretAuditKey(key: string): boolean {
  const raw = String(key || "").trim();
  if (!raw) return false;
  const normalized = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (SECRET_EXACT_NORMALIZED.has(normalized)) return true;
  if (
    normalized.includes("password") ||
    normalized.includes("secret") ||
    normalized.includes("signature") ||
    normalized.includes("accesstoken") ||
    normalized.includes("refreshtoken") ||
    normalized.includes("firebaseidtoken") ||
    normalized.includes("authorization") ||
    normalized.includes("cvv") ||
    normalized.endsWith("token") ||
    normalized.endsWith("otp") ||
    normalized.startsWith("otp")
  ) {
    return true;
  }
  // Split camelCase before word-boundary check so e.g. `myCardNumber`, `savedUpi`, `userOtp` match cleanly
  const spaced = raw.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return SECRET_WORD_RE.test(spaced);
}

/**
 * Masks any phone number so ONLY the last 2 digits are visible.
 */
export function maskPhoneToLast2(value: unknown): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 2) return "**";
  const last2 = digits.slice(-2);
  const maskLen = Math.max(6, Math.min(10, digits.length - 2));
  return `${"*".repeat(maskLen)}${last2}`;
}

/**
 * Masks any email address so ONLY the first 2 characters are visible.
 * Internal phone-derived emails (`p9876543210@girirajpower.internal`) mask to `p***@***` so phone digits never leak.
 */
export function maskEmailToFirst2(value: unknown): string {
  const clean = String(value ?? "").trim();
  if (!clean) return "***";
  const lower = clean.toLowerCase();
  if (lower.endsWith("@girirajpower.internal")) {
    return "p***@***";
  }
  const atIdx = clean.indexOf("@");
  if (atIdx <= 0) {
    return `${clean.slice(0, Math.min(2, clean.length))}***`;
  }
  const local = clean.slice(0, atIdx);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@***`;
}

export function sanitizeAuditString(raw: string): string {
  let out = raw;
  if (out.length > MAX_STRING_LENGTH) {
    out = `${out.slice(0, MAX_STRING_LENGTH)}...[truncated]`;
  }
  out = out.replace(BEARER_IN_TEXT_RE, "Bearer [REDACTED]");
  out = out.replace(JWT_IN_TEXT_RE, "[REDACTED_JWT]");
  out = out.replace(EMAIL_IN_TEXT_RE, (match) => maskEmailToFirst2(match));
  out = out.replace(PHONE_IN_TEXT_RE, (match) => maskPhoneToLast2(match));
  return out;
}

export function sanitizeActorId(actorId: string | null | undefined): string | null {
  if (actorId === null || actorId === undefined) return null;
  const trimmed = String(actorId).trim();
  if (!trimmed) return null;
  if (UUID_RE.test(trimmed)) return trimmed;
  if (trimmed.includes("@")) {
    return maskEmailToFirst2(trimmed);
  }
  const uidPhoneMatch = /^uid_(\+?\d{10,13})$/i.exec(trimmed);
  if (uidPhoneMatch) {
    return `uid_${maskPhoneToLast2(uidPhoneMatch[1])}`;
  }
  if (/^\+?\d[\d\s\-()]{7,16}\d$/.test(trimmed)) {
    return maskPhoneToLast2(trimmed);
  }
  return sanitizeAuditString(trimmed).slice(0, 160);
}

/**
 * Recursively strips secret keys and masks phones/emails in arbitrary JSON payloads.
 * Safe against circular references, Error objects, BigInt, Date, and deep nesting.
 */
export function redactAuditValue(
  value: unknown,
  keyName?: string,
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): unknown {
  if (value === null || value === undefined) return null;

  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (keyName && PHONE_KEY_RE.test(keyName)) {
      return maskPhoneToLast2(String(value));
    }
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "string") {
    if (keyName && EMAIL_KEY_RE.test(keyName)) {
      return maskEmailToFirst2(value);
    }
    if (keyName && PHONE_KEY_RE.test(keyName)) {
      return maskPhoneToLast2(value);
    }
    if (keyName && /^identifier$/i.test(keyName)) {
      if (value.includes("@")) return maskEmailToFirst2(value);
      if (/^\+?\d[\d\s\-()]{6,16}\d$/.test(value.trim())) return maskPhoneToLast2(value);
    }
    return sanitizeAuditString(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeAuditString(value.message || "Error"),
    };
  }
  if (Buffer.isBuffer(value)) {
    return `[Buffer:${value.length}B]`;
  }
  if (typeof value !== "object") {
    return String(value).slice(0, 200);
  }

  if (depth >= MAX_DEPTH) {
    return "[TruncatedDepth]";
  }
  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    const sliced = value.slice(0, MAX_ARRAY_LENGTH);
    return sliced.map((item) => redactAuditValue(item, undefined, depth + 1, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (isSecretAuditKey(k)) {
      // Strip secret keys completely
      continue;
    }
    if (v === undefined) continue;
    out[k] = redactAuditValue(v, k, depth + 1, seen);
  }
  return out;
}

function readHeaderString(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string
): string | null {
  if (!headers) return null;
  const val = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0] ? String(val[0]).trim() : null;
  if (typeof val === "string" && val.trim()) return val.trim();
  return null;
}

export function buildAuditLogRow(
  req: AuditRequestLike | null | undefined,
  input: AuditLogInput,
  resolveIp: (req: any) => string
): AuditLogRow {
  let ip: string | null = null;
  try {
    const resolved = req ? resolveIp(req) : "";
    ip = resolved && resolved !== "unknown" ? String(resolved).slice(0, 128) : null;
  } catch {
    ip = null;
  }

  const userAgentRaw = readHeaderString(req?.headers, "user-agent");
  const userAgent = userAgentRaw ? sanitizeAuditString(userAgentRaw).slice(0, 300) : null;

  const traceHeader =
    readHeaderString(req?.headers, "x-request-id") ||
    readHeaderString(req?.headers, "x-cloud-trace-context")?.split("/")[0] ||
    null;
  const requestId = traceHeader ? traceHeader.slice(0, 128) : crypto.randomUUID();

  const severity: AuditSeverity = VALID_SEVERITIES.has(input.severity as AuditSeverity)
    ? (input.severity as AuditSeverity)
    : "info";

  const redactedBefore =
    input.before !== undefined && input.before !== null
      ? redactAuditValue(input.before)
      : null;
  const redactedAfter =
    input.after !== undefined && input.after !== null
      ? redactAuditValue(input.after)
      : null;

  const rawMeta = input.metadata && typeof input.metadata === "object" ? input.metadata : {};
  const redactedMetaObj = redactAuditValue(rawMeta);
  const metadata =
    redactedMetaObj && typeof redactedMetaObj === "object" && !Array.isArray(redactedMetaObj)
      ? (redactedMetaObj as Record<string, unknown>)
      : {};

  return {
    actor_type: String(input.actorType || "system").slice(0, 64),
    actor_id: sanitizeActorId(input.actorId),
    action: String(input.action || "unknown").slice(0, 120),
    entity_type: input.entityType ? String(input.entityType).slice(0, 80) : null,
    entity_id: input.entityId ? sanitizeActorId(String(input.entityId)) : null,
    before: redactedBefore,
    after: redactedAfter,
    outcome: String(input.outcome || "success").slice(0, 40),
    severity,
    ip,
    user_agent: userAgent,
    request_id: requestId,
    metadata,
  };
}

/**
 * Sliding-window security alert evaluator with 30-minute cooldown per alert type:
 * - 5+ failed logins for one IP in 10 minutes
 * - 3+ refunds in 1 hour
 * - Any webhook signature failure
 */
export class AuditAlertTracker {
  private readonly failedLoginsByIp = new Map<string, number[]>();
  private readonly refundTimestamps: number[] = [];
  private readonly lastAlertByType = new Map<AuditAlertType, number>();

  private readonly FAILED_LOGIN_WINDOW_MS = 10 * 60 * 1000;
  private readonly FAILED_LOGIN_THRESHOLD = 5;
  private readonly REFUND_WINDOW_MS = 60 * 60 * 1000;
  private readonly REFUND_THRESHOLD = 3;
  private readonly COOLDOWN_MS = 30 * 60 * 1000;

  private canSendAlert(type: AuditAlertType, now: number): boolean {
    const lastSent = this.lastAlertByType.get(type);
    if (lastSent !== undefined && now - lastSent < this.COOLDOWN_MS) {
      return false;
    }
    this.lastAlertByType.set(type, now);
    return true;
  }

  public evaluate(row: AuditLogRow, now = Date.now()): AuditAlertEvent | null {
    // 1. Any webhook signature failure
    if (row.action === "payment.webhook" && row.outcome === "failure") {
      if (!this.canSendAlert("webhook_signature_failure", now)) return null;
      return {
        type: "webhook_signature_failure",
        subject: "[SmartRun Security Alert] Razorpay Webhook Signature Failure",
        summary: `A Razorpay webhook failed signature verification from IP ${row.ip || "unknown"}.`,
        details: {
          action: row.action,
          ip: row.ip,
          request_id: row.request_id,
          metadata: row.metadata,
        },
      };
    }

    // 2. 5+ failed logins for one IP in 10 minutes
    const isFailedLogin =
      row.outcome === "failure" &&
      (row.action === "auth.phone_login" ||
        row.action === "auth.login" ||
        row.action === "auth.admin_login");

    if (isFailedLogin && row.ip) {
      const cutoff = now - this.FAILED_LOGIN_WINDOW_MS;
      const existing = (this.failedLoginsByIp.get(row.ip) || []).filter((ts) => ts >= cutoff);
      existing.push(now);
      this.failedLoginsByIp.set(row.ip, existing);

      // Bound map growth under IP-spray attacks
      if (this.failedLoginsByIp.size > MAX_TRACKED_LOGIN_IPS) {
        for (const [ipKey, list] of this.failedLoginsByIp.entries()) {
          const fresh = list.filter((ts) => ts >= cutoff);
          if (fresh.length === 0) {
            this.failedLoginsByIp.delete(ipKey);
          } else {
            this.failedLoginsByIp.set(ipKey, fresh);
          }
          if (this.failedLoginsByIp.size <= MAX_TRACKED_LOGIN_IPS) break;
        }
      }

      if (existing.length >= this.FAILED_LOGIN_THRESHOLD) {
        if (!this.canSendAlert("failed_login_burst", now)) return null;
        return {
          type: "failed_login_burst",
          subject: `[SmartRun Security Alert] ${existing.length} Failed Logins From IP ${row.ip}`,
          summary: `Detected ${existing.length} failed login attempts from IP ${row.ip} within 10 minutes.`,
          details: {
            ip: row.ip,
            countIn10Min: existing.length,
            latestAction: row.action,
            actorId: row.actor_id,
            request_id: row.request_id,
          },
        };
      }
    }

    // 3. 3+ refunds in 1 hour
    if (row.action === "payment.refund" && row.outcome !== "denied") {
      const cutoff = now - this.REFUND_WINDOW_MS;
      while (this.refundTimestamps.length > 0 && this.refundTimestamps[0] < cutoff) {
        this.refundTimestamps.shift();
      }
      this.refundTimestamps.push(now);

      if (this.refundTimestamps.length >= this.REFUND_THRESHOLD) {
        if (!this.canSendAlert("refund_burst", now)) return null;
        return {
          type: "refund_burst",
          subject: `[SmartRun Security Alert] ${this.refundTimestamps.length} Refunds Triggered Within 1 Hour`,
          summary: `Detected ${this.refundTimestamps.length} refund events within the past 60 minutes.`,
          details: {
            countIn1Hour: this.refundTimestamps.length,
            latestEntityId: row.entity_id,
            actorType: row.actor_type,
            actorId: row.actor_id,
            ip: row.ip,
            request_id: row.request_id,
          },
        };
      }
    }

    return null;
  }
}

export interface CreateAuditLoggerDeps {
  resolveIp: (req: any) => string;
  insertRow: (row: AuditLogRow) => Promise<void> | void;
  sendAlert?: (alert: AuditAlertEvent) => Promise<void> | void;
  now?: () => number;
  alertTracker?: AuditAlertTracker;
}

/**
 * Creates a fire-and-forget audit logger that NEVER throws synchronously or asynchronously
 * and never blocks the calling request.
 */
export function createAuditLogger(deps: CreateAuditLoggerDeps) {
  const tracker = deps.alertTracker || new AuditAlertTracker();
  const getNow = deps.now || (() => Date.now());

  return function writeAuditLog(
    req: AuditRequestLike | null | undefined,
    input: AuditLogInput
  ): void {
    try {
      const row = buildAuditLogRow(req, input, deps.resolveIp);

      try {
        const insertPromise = deps.insertRow(row);
        if (insertPromise && typeof (insertPromise as Promise<void>).catch === "function") {
          (insertPromise as Promise<void>).catch(() => {
            // Swallow DB errors: audit logging must never fail or reject unhandled
          });
        }
      } catch {
        // Swallow synchronous insert errors
      }

      try {
        const alert = tracker.evaluate(row, getNow());
        if (alert && deps.sendAlert) {
          const alertPromise = deps.sendAlert(alert);
          if (alertPromise && typeof (alertPromise as Promise<void>).catch === "function") {
            (alertPromise as Promise<void>).catch(() => {
              // Swallow alert dispatch errors
            });
          }
        }
      } catch {
        // Swallow alert evaluator errors
      }
    } catch {
      // Never throw under any circumstance
    }
  };
}

export function encodeAuditCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ created_at: createdAt, id }), "utf-8").toString("base64url");
}

export function decodeAuditCursor(
  cursorRaw: unknown
): { created_at: string; id: string } | null {
  if (typeof cursorRaw !== "string" || !cursorRaw.trim() || cursorRaw.length > 256) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(cursorRaw.trim(), "base64url").toString("utf-8"));
    if (!decoded || typeof decoded !== "object") return null;
    const createdRaw = String((decoded as any).created_at || "").trim();
    const idRaw = String((decoded as any).id || "").trim();
    if (!UUID_RE.test(idRaw)) return null;
    const parsedDate = new Date(createdRaw);
    if (Number.isNaN(parsedDate.getTime())) return null;
    return {
      created_at: parsedDate.toISOString(),
      id: idRaw,
    };
  } catch {
    return null;
  }
}

export function parseAuditLogQuery(
  query: Record<string, unknown> | null | undefined
): { ok: true; params: AuditLogQueryParams } | { ok: false; error: string } {
  const q = query || {};
  const cleanStr = (v: unknown, maxLen = 160): string | undefined => {
    if (typeof v !== "string") return undefined;
    const t = v.trim();
    return t ? t.slice(0, maxLen) : undefined;
  };

  let limit = 50;
  if (q.limit !== undefined && q.limit !== "") {
    const parsedLimit = Number(q.limit);
    if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
      return { ok: false, error: "limit must be a positive integer between 1 and 200." };
    }
    limit = Math.min(200, Math.floor(parsedLimit));
  }

  let fromIso: string | undefined;
  const fromRaw = cleanStr(q.from, 64);
  if (fromRaw) {
    const d = new Date(fromRaw);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "Invalid 'from' timestamp." };
    }
    fromIso = d.toISOString();
  }

  let toIso: string | undefined;
  const toRaw = cleanStr(q.to, 64);
  if (toRaw) {
    const d = new Date(toRaw);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "Invalid 'to' timestamp." };
    }
    toIso = d.toISOString();
  }

  let severity: AuditSeverity | undefined;
  const sevRaw = cleanStr(q.severity, 32)?.toLowerCase();
  if (sevRaw) {
    if (!VALID_SEVERITIES.has(sevRaw as AuditSeverity)) {
      return { ok: false, error: "severity must be one of: info, warn, error, critical." };
    }
    severity = sevRaw as AuditSeverity;
  }

  let cursor: { created_at: string; id: string } | null = null;
  if (q.cursor !== undefined && q.cursor !== "") {
    cursor = decodeAuditCursor(q.cursor);
    if (!cursor) {
      return { ok: false, error: "Invalid pagination cursor." };
    }
  }

  return {
    ok: true,
    params: {
      actor_id: cleanStr(q.actor_id, 160),
      entity_id: cleanStr(q.entity_id, 160),
      action: cleanStr(q.action, 120),
      from: fromIso,
      to: toIso,
      severity,
      limit,
      cursor,
    },
  };
}
