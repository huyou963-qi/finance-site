import assert from "node:assert/strict";
import test from "node:test";
import {
  AppError,
  isAppError,
  isInternalError,
  isStateChangingMethod,
  safeClientErrorMessage,
} from "./appError";

test("AppError defaults expose based on status code", () => {
  const clientErr = new AppError("参数不合法", { code: "BAD_INPUT", status: 400 });
  const serverErr = new AppError("内部查询异常", { code: "DB_DOWN", status: 500 });
  const forcedExpose = new AppError("上游维护中", {
    code: "UPSTREAM_MAINT",
    status: 503,
    expose: true,
  });

  assert.equal(isAppError(clientErr), true);
  assert.equal(clientErr.expose, true);
  assert.equal(serverErr.expose, false);
  assert.equal(forcedExpose.expose, true);
});

test("isInternalError identifies Prisma, SQL, network, and filesystem errors", () => {
  const prismaNamed = Object.assign(new Error("Invalid `prisma.user.findUnique()` invocation"), {
    name: "PrismaClientKnownRequestError",
    code: "P2002",
  });
  assert.equal(isInternalError(prismaNamed), true);
  assert.equal(isInternalError({ code: "P2025", message: "Record not found" }), true);
  assert.equal(
    isInternalError(new Error('column "secret_col" does not exist in SELECT * FROM users')),
    true,
  );
  assert.equal(isInternalError(new Error("connect ECONNREFUSED 127.0.0.1:5432")), true);
  assert.equal(isInternalError(new Error("EACCES: permission denied, open '/var/data/x'")), true);
  assert.equal(isInternalError(new Error("案例名称不能为空")), false);
});

test("safeClientErrorMessage masks unknown and internal errors while preserving safe AppErrors", () => {
  const clientErr = new AppError("请填写策略名称", { code: "INVALID_NAME", status: 400 });
  const internalAppErr = new AppError("SELECT * FROM users failed", {
    code: "INTERNAL",
    status: 500,
  });
  const prismaErr = Object.assign(new Error("Can't reach database server at 10.0.0.2:5432"), {
    name: "PrismaClientInitializationError",
  });
  const plainValidation = new Error("交易动作必须填写数量和成交价");

  assert.equal(safeClientErrorMessage(clientErr, "操作失败"), "请填写策略名称");
  assert.equal(safeClientErrorMessage(internalAppErr, "服务异常"), "服务异常");
  assert.equal(safeClientErrorMessage(prismaErr, "查询失败"), "查询失败");
  assert.equal(safeClientErrorMessage(plainValidation, "查询失败"), "查询失败");
  assert.equal(
    safeClientErrorMessage(plainValidation, "操作失败", { allowPlainErrorMessage: true }),
    "交易动作必须填写数量和成交价",
  );
  assert.equal(
    safeClientErrorMessage(prismaErr, "操作失败", { allowPlainErrorMessage: true }),
    "操作失败",
  );
});

test("isStateChangingMethod classifies HTTP verbs", () => {
  assert.equal(isStateChangingMethod("GET"), false);
  assert.equal(isStateChangingMethod("head"), false);
  assert.equal(isStateChangingMethod("OPTIONS"), false);
  assert.equal(isStateChangingMethod("POST"), true);
  assert.equal(isStateChangingMethod("PUT"), true);
  assert.equal(isStateChangingMethod("PATCH"), true);
  assert.equal(isStateChangingMethod("DELETE"), true);
});
