import assert from "node:assert/strict";
import test from "node:test";
import { fetchWgcGoldEtfWorkbook } from "./goldEtfHoldings/client";
import { fetchShillerCapePage } from "./shillerCape/client";

test("WGC distinguishes expired sessions from other denials without logging response bodies", async (t) => {
  const key = "WGC_GOLD_ETF_XLSX_URL";
  const previous = process.env[key];
  process.env[key] = "https://example.test/monthly.xlsx";
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  let body = "<title>Your session has expired | World Gold Council</title>SECRET";
  t.mock.method(globalThis, "fetch", async () => new Response(body, { status: 403 }));
  await assert.rejects(fetchWgcGoldEtfWorkbook(), /403.*会话已过期.*WGC_GOLDHUB_COOKIE$/);
  body = "Forbidden SECRET";
  await assert.rejects(fetchWgcGoldEtfWorkbook(), /HTTP 403$/);
});

test("Multpl reports refused connections after retries and omits query parameters", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
  });
  await assert.rejects(fetchShillerCapePage({ url: "https://example.test/?key=SECRET" }),
    { message: "Multpl example.test 连接失败（3 次尝试）：ECONNREFUSED" });
  assert.equal(request.mock.callCount(), 3);
});
