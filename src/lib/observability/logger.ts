import { AsyncLocalStorage } from "node:async_hooks";
import type { NextRequest } from "next/server";
import { resolveRequestId } from "./requestId";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type RequestLogContext = {
  requestId: string;
  method?: string;
  path?: string;
  userId?: string;
  role?: string;
};

export type LogRecord = {
  ts: string;
  level: LogLevel;
  scope: string;
  msg: string;
  requestId?: string;
  method?: string;
  path?: string;
  userId?: string;
  role?: string;
  [key: string]: unknown;
};

export type LogSink = (level: LogLevel, line: string, record: LogRecord) => void;

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_RE =
  /pass(?:word|hash|salt)?|secret|token|authorization|cookie|api[-_]?key|totp|private[-_]?key|credential/i;
const CREDENTIAL_URL_RE = /([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi;
const PEM_BLOCK_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const MAX_STRING_LENGTH = 2000;
const MAX_DEPTH = 5;

const ALS_KEY = Symbol.for("finance-site.request-log-context");

function getStorage(): AsyncLocalStorage<RequestLogContext> {
  const g = globalThis as Record<symbol, AsyncLocalStorage<RequestLogContext> | undefined>;
  if (!g[ALS_KEY]) {
    g[ALS_KEY] = new AsyncLocalStorage<RequestLogContext>();
  }
  return g[ALS_KEY]!;
}

export function runWithRequestContext<T>(context: RequestLogContext, fn: () => T): T {
  return getStorage().run(context, fn);
}

export function getRequestLogContext(): RequestLogContext | undefined {
  return getStorage().getStore();
}

export function requestContextFromNextRequest(
  req: NextRequest | Request,
  extra?: Pick<RequestLogContext, "userId" | "role">,
): RequestLogContext {
  let path: string | undefined;
  try {
    path = new URL(req.url).pathname;
  } catch {
    path = undefined;
  }
  return {
    requestId: resolveRequestId(req),
    method: req.method,
    path,
    ...extra,
  };
}

function sanitizeString(raw: string): string {
  const masked = raw
    .replace(PEM_BLOCK_RE, "[REDACTED_PRIVATE_KEY]")
    .replace(CREDENTIAL_URL_RE, "$1[REDACTED]$3");
  if (masked.length > MAX_STRING_LENGTH) {
    return `${masked.slice(0, MAX_STRING_LENGTH)}...[truncated ${masked.length - MAX_STRING_LENGTH} chars]`;
  }
  return masked;
}

function serializeError(error: Error, depth: number, seen: WeakSet<object>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: error.name,
    message: sanitizeString(error.message),
  };
  const extra = error as Error & { code?: unknown; status?: unknown; cause?: unknown };
  if (typeof extra.code === "string" || typeof extra.code === "number") {
    out.code = extra.code;
  }
  if (typeof extra.status === "number") {
    out.status = extra.status;
  }
  if (error.stack) {
    const lines = error.stack.split(/\r?\n/).slice(0, 8).join("\n");
    out.stack = sanitizeString(lines);
  }
  if (extra.cause !== undefined && depth < MAX_DEPTH) {
    out.cause = sanitizeValue(extra.cause, depth + 1, seen);
  }
  return out;
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return sanitizeString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return serializeError(value, depth, seen);
  if (typeof value !== "object") return String(value);

  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_DEPTH) return "[MaxDepth]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else if (v !== undefined) {
      out[k] = sanitizeValue(v, depth + 1, seen);
    }
  }
  return out;
}

function configuredLevel(): LogLevel {
  const raw = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

function defaultSink(level: LogLevel, line: string): void {
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export type Logger = {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(defaultFields: Record<string, unknown>): Logger;
};

export function createLogger(
  scope: string,
  options?: {
    sink?: LogSink;
    minLevel?: LogLevel;
    defaultFields?: Record<string, unknown>;
  },
): Logger {
  const sink = options?.sink ?? defaultSink;
  const fixedMinLevel = options?.minLevel;
  const baseFields = options?.defaultFields ?? {};

  function emit(level: LogLevel, msg: string, fields?: Record<string, unknown>): void {
    const threshold = fixedMinLevel ?? configuredLevel();
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[threshold]) return;

    const ctx = getRequestLogContext();
    const seen = new WeakSet<object>();
    const sanitizedBase = sanitizeValue(baseFields, 0, seen) as Record<string, unknown>;
    const sanitizedFields = fields
      ? (sanitizeValue(fields, 0, seen) as Record<string, unknown>)
      : {};

    const record: LogRecord = {
      ts: new Date().toISOString(),
      level,
      scope,
      msg: sanitizeString(msg),
      ...(ctx?.requestId ? { requestId: ctx.requestId } : {}),
      ...(ctx?.method ? { method: ctx.method } : {}),
      ...(ctx?.path ? { path: ctx.path } : {}),
      ...(ctx?.userId ? { userId: ctx.userId } : {}),
      ...(ctx?.role ? { role: ctx.role } : {}),
      ...sanitizedBase,
      ...sanitizedFields,
    };

    const line = JSON.stringify(record);
    sink(level, line, record);
  }

  return {
    debug: (msg, fields) => emit("debug", msg, fields),
    info: (msg, fields) => emit("info", msg, fields),
    warn: (msg, fields) => emit("warn", msg, fields),
    error: (msg, fields) => emit("error", msg, fields),
    child: (defaultFields) =>
      createLogger(scope, {
        sink,
        minLevel: fixedMinLevel,
        defaultFields: { ...baseFields, ...defaultFields },
      }),
  };
}

/**
 * Route Handler 便捷日志方法：自动绑定 `x-request-id` / `method` / `path` 并脱敏输出结构化 JSON。
 */
export function logApiError(
  scope: string,
  req: NextRequest | Request | null | undefined,
  msg: string,
  error?: unknown,
  fields?: Record<string, unknown>,
): void {
  const log = createLogger(scope);
  const payload = { ...(error !== undefined ? { error } : {}), ...fields };
  if (req) {
    runWithRequestContext(requestContextFromNextRequest(req), () => log.error(msg, payload));
  } else {
    log.error(msg, payload);
  }
}

export function logApiWarn(
  scope: string,
  req: NextRequest | Request | null | undefined,
  msg: string,
  error?: unknown,
  fields?: Record<string, unknown>,
): void {
  const log = createLogger(scope);
  const payload = { ...(error !== undefined ? { error } : {}), ...fields };
  if (req) {
    runWithRequestContext(requestContextFromNextRequest(req), () => log.warn(msg, payload));
  } else {
    log.warn(msg, payload);
  }
}
