import type { NextRequest } from "next/server";
import { isStateChangingMethod } from "./appError";

/**
 * 与 src/lib/auth.ts 保持一致（middleware 运行于 Edge Runtime，不可导入含 Prisma 的 auth.ts）。
 */
export const SESSION_COOKIE_NAME = "finance_sid";

/**
 * 全站基础安全响应头（不覆盖具体路由已设置的更严格响应头，如 OAuth 同意页 CSP）。
 */
export const BASELINE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

export function applyBaselineSecurityHeaders(headers: Headers): void {
  for (const [name, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
    if (!headers.has(name)) {
      headers.set(name, value);
    }
  }
  if (process.env.NODE_ENV === "production" && !headers.has("Strict-Transport-Security")) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

/**
 * 明确豁免 middleware 严格 Origin 检查的接口：
 * - /api/analytics/collect：支持浏览器 sendBeacon 缺 Origin 场景，内部以 isAllowedAnalyticsOrigin 校验。
 * - MCP / OAuth token / revoke 与第三方支付异步回调：面向非浏览器或机器客户端。
 */
export const COOKIE_CSRF_EXEMPT_PATHS: ReadonlySet<string> = new Set([
  "/api/analytics/collect",
  "/api/mcp",
  "/api/mcp/oauth/token",
  "/api/mcp/oauth/revoke",
  "/api/articles/mcp",
  "/api/articles/oauth/token",
  "/api/articles/oauth/revoke",
  "/api/billing/zpay/notify",
]);

/**
 * 判定当前请求是否需要由 middleware 统一执行 Cookie 写接口同源校验（CSRF 防线）：
 * - 仅针对 /api/** 状态变更方法（POST/PUT/PATCH/DELETE）；
 * - 携带会话 Cookie（finance_sid）且未使用 Bearer 机器凭证；
 * - 未命中显式豁免路径。
 */
export function shouldEnforceCookieCsrf(req: NextRequest, pathname: string): boolean {
  if (!(pathname === "/api" || pathname.startsWith("/api/"))) return false;
  if (!isStateChangingMethod(req.method)) return false;
  if (COOKIE_CSRF_EXEMPT_PATHS.has(pathname)) return false;
  if (!req.cookies.get(SESSION_COOKIE_NAME)?.value) return false;
  const authHeader = req.headers.get("authorization") ?? "";
  if (/^bearer\s+/i.test(authHeader.trim())) return false;
  return true;
}

/**
 * 取边缘反代透传的客户端 IP：优先 nginx `X-Real-IP`，其次 `X-Forwarded-For` 最右侧
 * （最右侧由本站反代追加，左侧可由客户端伪造）。
 */
export function extractClientIp(req: NextRequest): string {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const xf = req.headers.get("x-forwarded-for");
  if (xf) {
    const parts = xf.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1]!;
  }
  return "unknown";
}
