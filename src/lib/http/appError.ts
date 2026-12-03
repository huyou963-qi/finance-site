/**
 * 统一的类型化业务/权限/HTTP 错误基类。
 * 用于替代基于中文错误文案子串匹配的 HTTP 状态码判定，并控制是否向客户端暴露错误详情。
 */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly expose: boolean;

  constructor(
    message: string,
    options: { code: string; status: number; expose?: boolean; cause?: unknown },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code;
    this.status = options.status;
    this.expose = options.expose ?? options.status < 500;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

const INTERNAL_ERROR_RE =
  /prisma|connectorerror|can't reach database|econnrefused|econnreset|etimedout|enotfound|eacces|enoent|enospc|erofs|eperm|select\s+.+\s+from|insert\s+into|update\s+.+\s+set|delete\s+from|postgresql:\/\/|mysql:\/\/|syntax error at or near|column\s+"|relation\s+"/i;

export function isInternalError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const rec = error as { name?: unknown; code?: unknown; message?: unknown };
  if (typeof rec.name === "string" && rec.name.startsWith("Prisma")) return true;
  if (typeof rec.code === "string" && /^P\d{4}$/.test(rec.code)) return true;
  if (typeof rec.message === "string" && INTERNAL_ERROR_RE.test(rec.message)) return true;
  return false;
}

/**
 * 面向客户的安全错误提示：
 * - AppError 且 expose=true → 透出业务文案；
 * - 500 未知异常或含 Prisma/SQL/连接细节的错误 → 收敛为通用 fallback，禁止泄漏内部结构。
 */
export function safeClientErrorMessage(
  error: unknown,
  fallback: string,
  options?: { allowPlainErrorMessage?: boolean },
): string {
  if (isAppError(error)) {
    return error.expose ? error.message : fallback;
  }
  if (
    options?.allowPlainErrorMessage &&
    error instanceof Error &&
    error.message.trim() &&
    !isInternalError(error)
  ) {
    return error.message;
  }
  return fallback;
}

const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isStateChangingMethod(method: string | undefined | null): boolean {
  if (!method) return false;
  return !SAFE_HTTP_METHODS.has(method.toUpperCase());
}
