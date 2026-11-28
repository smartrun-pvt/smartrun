import test from "node:test";
import assert from "node:assert/strict";
import { classifyExpressError, sanitizePrototypePollution } from "./httpErrorHelper";

test("classifyExpressError maps body-parser malformed JSON SyntaxError to 400 without server error log", () => {
  const err: any = new SyntaxError("Unexpected token i in JSON at position 1");
  err.status = 400;
  err.statusCode = 400;
  err.type = "entity.parse.failed";
  err.body = "{invalid_json";

  const result = classifyExpressError(err);
  assert.equal(result.status, 400);
  assert.equal(result.logAsServerError, false);
  assert.match(result.message, /Bad Request/i);
});

test("classifyExpressError maps SyntaxError with body property even without type to 400", () => {
  const err: any = new SyntaxError("Unexpected end of JSON input");
  err.body = "{";

  const result = classifyExpressError(err);
  assert.equal(result.status, 400);
  assert.equal(result.logAsServerError, false);
});

test("classifyExpressError maps entity.too.large and parameters.too.many to 413", () => {
  assert.equal(
    classifyExpressError({ status: 413, type: "entity.too.large" }).status,
    413
  );
  assert.equal(
    classifyExpressError({ status: 413, type: "parameters.too.many" }).status,
    413
  );
  assert.equal(
    classifyExpressError({ status: 413, type: "entity.too.large" }).logAsServerError,
    false
  );
});

test("classifyExpressError maps unsupported content-encoding and charset to 415", () => {
  const enc = classifyExpressError({ status: 415, type: "encoding.unsupported" });
  assert.equal(enc.status, 415);
  assert.equal(enc.logAsServerError, false);

  const charset = classifyExpressError({ status: 415, type: "charset.unsupported" });
  assert.equal(charset.status, 415);
  assert.equal(charset.logAsServerError, false);
});

test("classifyExpressError maps corrupt zlib decompression errors (Z_DATA_ERROR) to 400", () => {
  const zlibErr: any = new Error("incorrect header check");
  zlibErr.code = "Z_DATA_ERROR";
  zlibErr.errno = -3;

  const result = classifyExpressError(zlibErr);
  assert.equal(result.status, 400);
  assert.equal(result.logAsServerError, false);
});

test("classifyExpressError maps URIError and Failed to decode param to 404 plain text", () => {
  const uriErr = new URIError("Failed to decode param '/%c0%af'");
  const result = classifyExpressError(uriErr);
  assert.equal(result.status, 404);
  assert.equal(result.isPlainText, true);
  assert.equal(result.logAsServerError, false);
});

test("classifyExpressError maps generic 4xx status errors cleanly without leaking internal messages", () => {
  const err = { status: 405, message: "Internal stack path /app/server.ts" };
  const result = classifyExpressError(err);
  assert.equal(result.status, 405);
  assert.equal(result.message, "Method Not Allowed");
  assert.equal(result.logAsServerError, false);
});

test("classifyExpressError preserves 500 and server error logging for genuine unexpected errors", () => {
  const dbErr = new Error("Connection refused to Postgres");
  const result = classifyExpressError(dbErr);
  assert.equal(result.status, 500);
  assert.equal(result.message, "Internal Server Error");
  assert.equal(result.logAsServerError, true);
});

test("sanitizePrototypePollution strips dangerous keys safely and handles deeply nested & cyclic payloads without stack overflow", () => {
  const parsed = JSON.parse(
    '{"name":"wire","__proto__":{"polluted":true},"nested":{"constructor":{"prototype":{"x":1}},"ok":42}}'
  );
  sanitizePrototypePollution(parsed);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, "__proto__"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.nested, "constructor"), false);
  assert.equal(parsed.name, "wire");
  assert.equal(parsed.nested.ok, 42);

  // Build 10,000-level deep object (would throw RangeError with naive recursion)
  let deep: Record<string, any> = {};
  const root = deep;
  for (let i = 0; i < 10000; i++) {
    deep.a = {};
    deep = deep.a;
  }
  assert.doesNotThrow(() => sanitizePrototypePollution(root));

  // Cyclic reference guard
  const cyclic: Record<string, any> = { ok: true };
  cyclic.self = cyclic;
  assert.doesNotThrow(() => sanitizePrototypePollution(cyclic));
});
