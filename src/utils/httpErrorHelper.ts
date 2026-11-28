/**
 * Pure HTTP error classification & iterative prototype-pollution sanitization helpers
 * for Express middleware in server.ts.
 *
 * Ensures malformed client/scanner requests (invalid JSON, bad charset/encoding,
 * oversized payloads, corrupt compressed bodies, aborted streams, malformed URIs)
 * return RFC-compliant 4xx responses instead of false-positive HTTP 500s in Cloud Run.
 */

export interface ClassifiedHttpError {
  status: number;
  message: string;
  isPlainText?: boolean;
  logAsServerError: boolean;
}

const BODY_PARSER_CLIENT_ERROR_MESSAGES: Record<string, { status: number; message: string }> = {
  "entity.parse.failed": {
    status: 400,
    message: "Bad Request: Malformed request body."
  },
  "entity.verify.failed": {
    status: 400,
    message: "Bad Request: Request body verification failed."
  },
  "request.aborted": {
    status: 400,
    message: "Bad Request: Request was aborted before completion."
  },
  "request.size.invalid": {
    status: 400,
    message: "Bad Request: Content-Length did not match request body size."
  },
  "stream.encoding.set": {
    status: 400,
    message: "Bad Request: Invalid request stream encoding."
  },
  "entity.too.large": {
    status: 413,
    message: "Payload Too Large."
  },
  "parameters.too.many": {
    status: 413,
    message: "Payload Too Large: Too many form parameters."
  },
  "encoding.unsupported": {
    status: 415,
    message: "Unsupported Media Type: Content encoding is not supported."
  },
  "charset.unsupported": {
    status: 415,
    message: "Unsupported Media Type: Character set is not supported."
  }
};

const ZLIB_CLIENT_ERROR_CODES = new Set([
  "Z_DATA_ERROR",
  "Z_BUF_ERROR",
  "Z_NEED_DICT",
  "Z_STREAM_ERROR"
]);

/**
 * Classifies an Express middleware error into a safe HTTP status code,
 * client-safe message, and whether it represents a genuine server fault
 * that should be logged to stderr / Cloud Run Error Reporting.
 */
export function classifyExpressError(err: any): ClassifiedHttpError {
  const errName = typeof err?.name === "string" ? err.name : "";
  const errMessage = typeof err?.message === "string" ? err.message : "";
  const errType = typeof err?.type === "string" ? err.type : "";
  const errCode = typeof err?.code === "string" ? err.code : "";

  // 1. Malformed URI percent-encoding (e.g. /%c0%af, /%FF)
  if (
    err instanceof URIError ||
    errName === "URIError" ||
    errMessage.includes("Failed to decode param")
  ) {
    return {
      status: 404,
      message: "Not Found",
      isPlainText: true,
      logAsServerError: false
    };
  }

  // 2. Known body-parser / raw-body client errors
  if (errType && BODY_PARSER_CLIENT_ERROR_MESSAGES[errType]) {
    const mapped = BODY_PARSER_CLIENT_ERROR_MESSAGES[errType];
    return {
      status: mapped.status,
      message: mapped.message,
      logAsServerError: false
    };
  }

  // 3. Corrupt compressed request bodies (e.g. Content-Encoding: gzip with non-gzip bytes)
  if (errCode && ZLIB_CLIENT_ERROR_CODES.has(errCode)) {
    return {
      status: 400,
      message: "Bad Request: Invalid compressed request body.",
      logAsServerError: false
    };
  }

  // 4. Body-parser JSON SyntaxError (body-parser attaches status=400 and/or body property)
  const rawStatus =
    typeof err?.status === "number"
      ? err.status
      : typeof err?.statusCode === "number"
        ? err.statusCode
        : null;

  if (
    (err instanceof SyntaxError || errName === "SyntaxError") &&
    (rawStatus === 400 || (err && typeof err === "object" && "body" in err))
  ) {
    return {
      status: 400,
      message: "Bad Request: Malformed JSON payload.",
      logAsServerError: false
    };
  }

  // 5. Any other explicit 4xx HTTP client error (e.g. from middleware/libraries)
  if (rawStatus !== null && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 500) {
    const safeStatusMessage: Record<number, string> = {
      400: "Bad Request",
      401: "Unauthorized",
      403: "Forbidden",
      404: "Not Found",
      405: "Method Not Allowed",
      406: "Not Acceptable",
      408: "Request Timeout",
      409: "Conflict",
      411: "Length Required",
      413: "Payload Too Large",
      414: "URI Too Long",
      415: "Unsupported Media Type",
      422: "Unprocessable Entity",
      429: "Too Many Requests"
    };
    return {
      status: rawStatus,
      message: safeStatusMessage[rawStatus] || "Bad Request",
      logAsServerError: false
    };
  }

  // 6. Genuine unexpected server error (5xx)
  return {
    status: 500,
    message: "Internal Server Error",
    logAsServerError: true
  };
}

const DANGEROUS_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Iteratively strips prototype-pollution keys (`__proto__`, `constructor`, `prototype`)
 * from parsed request bodies without risking recursive stack overflow on deeply nested
 * scanner payloads.
 */
export function sanitizePrototypePollution(
  root: unknown,
  options?: { maxDepth?: number; maxNodes?: number }
): void {
  if (!root || typeof root !== "object") return;

  const maxDepth = options?.maxDepth ?? 64;
  const maxNodes = options?.maxNodes ?? 20000;
  const visited = new WeakSet<object>();
  const stack: Array<{ node: Record<string, any>; depth: number }> = [
    { node: root as Record<string, any>, depth: 0 }
  ];
  let processedNodes = 0;

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) break;

    const { node, depth } = current;
    if (!node || typeof node !== "object" || visited.has(node)) continue;
    visited.add(node);

    processedNodes += 1;
    if (processedNodes > maxNodes) break;

    let keys: string[];
    try {
      keys = Object.keys(node);
    } catch {
      continue;
    }

    for (const key of keys) {
      if (DANGEROUS_PROTO_KEYS.has(key)) {
        try {
          delete node[key];
        } catch {
          // Ignore non-configurable properties safely
        }
      } else if (depth < maxDepth) {
        const value = node[key];
        if (value && typeof value === "object") {
          stack.push({ node: value, depth: depth + 1 });
        }
      }
    }
  }
}
