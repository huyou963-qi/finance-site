import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";
import { AppError, isAppError, isStateChangingMethod } from "@/lib/http/appError";
import { SameOriginError } from "@/lib/http/sameOrigin";
import {
  AdminAuthError,
  adminErrorResponse,
  enforceAdminWriteOrigin,
  requireAdmin,
  requireAdminPermission,
} from "./requireAdmin";

function makeReq(method: string, origin?: string | null) {
  const headers = new Headers();
  if (origin) headers.set("origin", origin);
  return new NextRequest("https://www.gekkotech.cn/api/admin/feature-access", {
    method,
    headers,
  });
}

describe("AppError & AdminAuthError", () => {
  it("identifies typed errors and preserves HTTP semantics", () => {
    const unauth = new AdminAuthError("未登录", { code: "UNAUTHENTICATED", status: 401 });
    const forbidden = new AdminAuthError("无管理员权限", { code: "FORBIDDEN", status: 403 });
    const originErr = new SameOriginError();

    assert.equal(isAppError(unauth), true);
    assert.equal(isAppError(forbidden), true);
    assert.equal(isAppError(originErr), true);
    assert.equal(isAppError(new Error("plain")), false);

    assert.deepEqual(adminErrorResponse(unauth), {
      message: "未登录",
      status: 401,
      code: "UNAUTHENTICATED",
    });
    assert.deepEqual(adminErrorResponse(forbidden), {
      message: "无管理员权限",
      status: 403,
      code: "FORBIDDEN",
    });
    assert.deepEqual(adminErrorResponse(originErr), {
      message: "请从本站页面操作",
      status: 403,
      code: "INVALID_ORIGIN",
    });
  });

  it("masks unexposed AppError and unexpected 500 errors without substring misclassification", () => {
    const internalAppErr = new AppError("pg connection refused on 127.0.0.1:5432", {
      code: "DB_DOWN",
      status: 503,
      expose: false,
    });
    assert.deepEqual(adminErrorResponse(internalAppErr), {
      message: "服务内部错误，请稍后重试",
      status: 503,
      code: "DB_DOWN",
    });

    // 普通 Error 即使包含「权限」「未登录」字样，也不会被误判为 401/403，且默认 500 不向客户端透传底层细节
    const origError = console.error;
    console.error = () => {};
    try {
      const dbErr = new Error("Prisma: table 权限_policy failed");
      assert.deepEqual(adminErrorResponse(dbErr), {
        message: "服务内部错误，请稍后重试",
        status: 500,
      });
    } finally {
      console.error = origError;
    }

    // 显式 fallbackStatus: 400 的业务校验分支保留校验提示，也不误判为 403
    const validationErr = new Error("角色权限字段不能为空");
    assert.deepEqual(adminErrorResponse(validationErr, { fallbackStatus: 400 }), {
      message: "角色权限字段不能为空",
      status: 400,
    });
  });
});

describe("enforceAdminWriteOrigin & requireAdmin CSRF guard", () => {
  it("classifies safe vs state-changing HTTP methods", () => {
    assert.equal(isStateChangingMethod("GET"), false);
    assert.equal(isStateChangingMethod("HEAD"), false);
    assert.equal(isStateChangingMethod("OPTIONS"), false);
    assert.equal(isStateChangingMethod("POST"), true);
    assert.equal(isStateChangingMethod("PUT"), true);
    assert.equal(isStateChangingMethod("PATCH"), true);
    assert.equal(isStateChangingMethod("DELETE"), true);
  });

  it("allows safe methods without Origin and enforces same-origin on write methods", async () => {
    const prevBase = process.env.APP_BASE_URL;
    process.env.APP_BASE_URL = "https://www.gekkotech.cn";
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.BILLING_ALLOWED_ORIGINS;
    try {
      assert.doesNotThrow(() => enforceAdminWriteOrigin(makeReq("GET", null)));
      assert.doesNotThrow(() => enforceAdminWriteOrigin(makeReq("HEAD", null)));
      assert.doesNotThrow(() => enforceAdminWriteOrigin(makeReq("POST", "https://www.gekkotech.cn")));
      assert.doesNotThrow(() => enforceAdminWriteOrigin(makeReq("PUT", "https://www.gekkotech.cn")));
      assert.doesNotThrow(() => enforceAdminWriteOrigin(makeReq("PATCH", "https://www.gekkotech.cn")));
      assert.doesNotThrow(() => enforceAdminWriteOrigin(makeReq("DELETE", "https://www.gekkotech.cn")));

      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        assert.throws(() => enforceAdminWriteOrigin(makeReq(method, null)), SameOriginError);
        assert.throws(
          () => enforceAdminWriteOrigin(makeReq(method, "https://evil.example")),
          SameOriginError,
        );
      }

      // 跨站/缺 Origin 的写请求在 requireAdmin / requireAdminPermission 阶段直接被 SameOriginError(403) 拒绝
      await assert.rejects(() => requireAdmin(makeReq("POST", "https://evil.example")), SameOriginError);
      await assert.rejects(
        () => requireAdminPermission(makeReq("DELETE", null), "users:write"),
        SameOriginError,
      );
    } finally {
      if (prevBase === undefined) delete process.env.APP_BASE_URL;
      else process.env.APP_BASE_URL = prevBase;
    }
  });
});
