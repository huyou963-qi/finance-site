import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import {
  BASELINE_SECURITY_HEADERS,
  SESSION_COOKIE_NAME,
  applyBaselineSecurityHeaders,
  extractClientIp,
  shouldEnforceCookieCsrf,
} from "./securityPolicy";

function makeReq(
  path: string,
  options?: { method?: string; cookie?: string; headers?: Record<string, string> },
): NextRequest {
  const headers = new Headers(options?.headers);
  if (options?.cookie) headers.set("cookie", options.cookie);
  return new NextRequest(`https://gekkotech.cn${path}`, {
    method: options?.method ?? "POST",
    headers,
  });
}

test("applyBaselineSecurityHeaders sets missing defaults without overwriting stricter route headers", () => {
  const headers = new Headers({ "Referrer-Policy": "same-origin" });
  applyBaselineSecurityHeaders(headers);

  assert.equal(headers.get("Referrer-Policy"), "same-origin");
  assert.equal(headers.get("X-Content-Type-Options"), BASELINE_SECURITY_HEADERS["X-Content-Type-Options"]);
  assert.equal(headers.get("X-Frame-Options"), BASELINE_SECURITY_HEADERS["X-Frame-Options"]);
  assert.equal(headers.get("Permissions-Policy"), BASELINE_SECURITY_HEADERS["Permissions-Policy"]);
});

test("shouldEnforceCookieCsrf enforces same-origin on cookie-authenticated API mutations", () => {
  const cookie = `${SESSION_COOKIE_NAME}=session-token-123`;
  assert.equal(shouldEnforceCookieCsrf(makeReq("/api/equity/backtest", { method: "POST", cookie }), "/api/equity/backtest"), true);
  assert.equal(shouldEnforceCookieCsrf(makeReq("/api/investments/abc", { method: "PATCH", cookie }), "/api/investments/abc"), true);
  assert.equal(shouldEnforceCookieCsrf(makeReq("/api/articles/1/comments/2", { method: "DELETE", cookie }), "/api/articles/1/comments/2"), true);
  assert.equal(shouldEnforceCookieCsrf(makeReq("/api/investments/abc/trade-plan", { method: "PUT", cookie }), "/api/investments/abc/trade-plan"), true);
});

test("shouldEnforceCookieCsrf skips GET, non-API, anonymous, Bearer, and explicit exempt paths", () => {
  const cookie = `${SESSION_COOKIE_NAME}=session-token-123`;

  assert.equal(shouldEnforceCookieCsrf(makeReq("/api/equity/backtest", { method: "GET", cookie }), "/api/equity/backtest"), false);
  assert.equal(shouldEnforceCookieCsrf(makeReq("/macro", { method: "POST", cookie }), "/macro"), false);
  assert.equal(shouldEnforceCookieCsrf(makeReq("/api/equity/backtest", { method: "POST" }), "/api/equity/backtest"), false);
  assert.equal(
    shouldEnforceCookieCsrf(
      makeReq("/api/equity/backtest", { method: "POST", cookie, headers: { Authorization: "Bearer tok" } }),
      "/api/equity/backtest",
    ),
    false,
  );

  for (const exempt of [
    "/api/analytics/collect",
    "/api/mcp",
    "/api/mcp/oauth/token",
    "/api/articles/mcp",
    "/api/billing/zpay/notify",
  ]) {
    assert.equal(shouldEnforceCookieCsrf(makeReq(exempt, { method: "POST", cookie }), exempt), false, exempt);
  }
});

test("extractClientIp prefers x-real-ip, then rightmost x-forwarded-for, then unknown", () => {
  assert.equal(
    extractClientIp(makeReq("/api/auth/register", { headers: { "x-real-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9, 5.6.7.8" } })),
    "1.2.3.4",
  );
  assert.equal(
    extractClientIp(makeReq("/api/auth/register", { headers: { "x-forwarded-for": "9.9.9.9, 5.6.7.8" } })),
    "5.6.7.8",
  );
  assert.equal(extractClientIp(makeReq("/api/auth/register")), "unknown");
});
