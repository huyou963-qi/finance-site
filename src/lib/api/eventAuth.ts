import { NextRequest } from "next/server";
import { getUserByRequest } from "@/lib/auth";
import {
  AdminAuthError,
  requireAdmin as requireCanonicalAdmin,
  adminErrorResponse,
} from "@/lib/auth/requireAdmin";
import { isAppError, isInternalError, safeClientErrorMessage } from "@/lib/http/appError";

export async function requireUser(req: NextRequest) {
  const user = await getUserByRequest(req);
  if (!user) throw new AdminAuthError("请先登录", { code: "UNAUTHENTICATED", status: 401 });
  return user;
}

/**
 * 统一到 `@/lib/auth/requireAdmin`（含写操作同源校验与员工必须已绑定 TOTP 的会话语义）。
 * 对外仍抛「请先登录」以兼容既有调用方文案预期。
 */
export async function requireAdmin(req: NextRequest) {
  try {
    return await requireCanonicalAdmin(req);
  } catch (error) {
    if (error instanceof AdminAuthError && error.status === 401) {
      throw new AdminAuthError("请先登录", { code: "UNAUTHENTICATED", status: 401 });
    }
    throw error;
  }
}

export function apiErrorResponse(e: unknown, fallback = "请求处理失败") {
  if (isAppError(e)) {
    return { msg: e.expose ? e.message : fallback, status: e.status };
  }
  if (isInternalError(e)) {
    return { msg: fallback, status: 500 };
  }
  const msg = safeClientErrorMessage(e, fallback, { allowPlainErrorMessage: true });
  const status = msg.includes("请先登录") || msg.includes("未登录")
    ? 401
    : msg.includes("管理员") || msg.includes("权限")
      ? 403
      : msg.includes("不存在")
        ? 404
        : 400;
  return { msg, status };
}

export { adminErrorResponse };
