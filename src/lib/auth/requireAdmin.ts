import type { NextRequest } from "next/server";
import { getUserByRequest } from "@/lib/auth";
import { hasAdminPermission, type AdminPermission } from "@/lib/auth/types";
import { AppError, isAppError, isStateChangingMethod } from "@/lib/http/appError";
import { requireSameOrigin } from "@/lib/http/sameOrigin";
import { createLogger } from "@/lib/observability/logger";

const adminLog = createLogger("admin-api");

export class AdminAuthError extends AppError {
  constructor(
    message: string,
    options: { code: "UNAUTHENTICATED" | "FORBIDDEN"; status: 401 | 403 },
  ) {
    super(message, { code: options.code, status: options.status, expose: true });
    this.name = "AdminAuthError";
  }
}

export function enforceAdminWriteOrigin(req: NextRequest): void {
  if (isStateChangingMethod(req.method)) {
    requireSameOrigin(req);
  }
}

export async function requireAdmin(req: NextRequest) {
  enforceAdminWriteOrigin(req);
  const me = await getUserByRequest(req);
  if (!me) throw new AdminAuthError("未登录", { code: "UNAUTHENTICATED", status: 401 });
  if (me.role !== "admin") {
    throw new AdminAuthError("无管理员权限", { code: "FORBIDDEN", status: 403 });
  }
  return me;
}

export async function requireAdminPermission(req: NextRequest, permission: AdminPermission) {
  enforceAdminWriteOrigin(req);
  const me = await getUserByRequest(req);
  if (!me) throw new AdminAuthError("未登录", { code: "UNAUTHENTICATED", status: 401 });
  if (!hasAdminPermission(me.role, permission)) {
    throw new AdminAuthError("无管理员权限", { code: "FORBIDDEN", status: 403 });
  }
  return me;
}

export type AdminErrorResponseOptions = {
  fallbackMessage?: string;
  fallbackStatus?: number;
};

/**
 * 统一将管理端异常转换为 HTTP 响应结构：
 * - AppError（含 AdminAuthError / SameOriginError）按强类型 status/code/expose 返回；
 * - fallbackStatus < 500 时允许透传普通 Error.message（用于显式业务校验 400 分支）；
 * - 未知 5xx 异常仅打服务端日志，返回安全通用提示，避免泄漏底层数据库或堆栈细节。
 */
export function adminErrorResponse(
  e: unknown,
  options?: AdminErrorResponseOptions,
): { message: string; status: number; code?: string } {
  const fallbackMessage = options?.fallbackMessage ?? "服务内部错误，请稍后重试";
  const fallbackStatus = options?.fallbackStatus ?? 500;

  if (isAppError(e)) {
    return {
      message: e.expose ? e.message : fallbackMessage,
      status: e.status,
      code: e.code,
    };
  }

  if (e instanceof Error && fallbackStatus < 500) {
    return { message: e.message, status: fallbackStatus };
  }

  if (e !== undefined) {
    adminLog.error("unhandled admin api error", { error: e, fallbackStatus });
  }
  return { message: fallbackMessage, status: fallbackStatus };
}
