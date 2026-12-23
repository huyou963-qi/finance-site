import assert from "node:assert/strict";
import test from "node:test";
import {
  isEmptyAdResponse,
  isExtensionScriptError,
  isFastForwardedWebpackChunkTimeout,
  isPageExitAbort,
} from "./browserNoise";

const emptyAd = {
  code: 30005,
  message: "Ad loaded,but response or ad data is empty, and reqId is : d74cb3dfde1e4bdd93f18abbf015854a",
};

test("过滤已知广告空数据对象与 JSON 字符串，支持不同请求 ID", () => {
  assert.equal(isEmptyAdResponse(emptyAd), true);
  assert.equal(isEmptyAdResponse(JSON.stringify(emptyAd)), true);
  assert.equal(isEmptyAdResponse({ ...emptyAd, message: emptyAd.message.replace(/d74c.*$/, "0123456789abcdef0123456789abcdef") }), true);
});

test("保留业务异常、其他广告错误和不完整的空数据错误", () => {
  for (const reason of [null, undefined, 30005, "ad error", "{invalid JSON", [],
    { code: 30005, message: "business failure" },
    { ...emptyAd, code: 30006 }, { ...emptyAd, code: "30005" },
    { message: emptyAd.message }, { ...emptyAd, message: emptyAd.message + " extra" },
    new Error(emptyAd.message), Object.assign(new Error(emptyAd.message), { code: 30005 }),
  ]) assert.equal(isEmptyAdResponse(reason), false);
});

test("识别 Chrome/Firefox/Safari 插件实际抛错位置", () => {
  for (const scheme of ["chrome-extension", "moz-extension", "safari-web-extension"]) {
    const url = `${scheme}://example/userscript.js:8:14`;
    assert.equal(isExtensionScriptError(url), true);
    assert.equal(isExtensionScriptError(undefined, `ReferenceError: require is not defined\n    at Proxy.<anonymous> (${url})\n    at app.js:1:1`), true);
    assert.equal(isExtensionScriptError(undefined, `fn@${url}\nother@https://example.com/app.js:1:1`), true);
  }
});

test("本站错误即使后续调用栈或错误消息提及插件仍须上报", () => {
  const app = "https://example.com/_next/static/chunks/app.js:1:1";
  const extension = "chrome-extension://example/script.js:1:1";
  assert.equal(isExtensionScriptError(app, `Error\n    at ${extension}`), false);
  assert.equal(isExtensionScriptError(undefined, `Error: ${extension}\n    at ${app}\n    at ${extension}`), false);
  assert.equal(isExtensionScriptError(undefined, "Error: require is not defined"), false);
  assert.equal(isExtensionScriptError(`${app}?url=${extension}`), false);
  assert.equal(isExtensionScriptError(undefined, `Error\n    at ${app}?url=${extension}`), false);
  assert.equal(isExtensionScriptError(), false);
});

test("仅页面离开期间的 AbortError 是导航取消，其他错误与恢复后的取消仍上报", () => {
  const abort = new DOMException("signal is aborted without reason", "AbortError");
  assert.equal(isPageExitAbort(abort, true), true);
  assert.equal(isPageExitAbort(abort, false), false);
  assert.equal(isPageExitAbort(new Error("signal is aborted without reason"), true), false);
  assert.equal(isPageExitAbort({ name: "TimeoutError" }, true), false);
  assert.equal(isPageExitAbort("AbortError", true), false);
  assert.equal(isPageExitAbort(null, true), false);
});

test("识别无头扫描器快进时钟触发的 webpack chunk timeout，保留真实超时与其他 chunk 错误", () => {
  const timeoutMsg =
    "Loading chunk 8039 failed.\n(timeout: https://www.gekkotech.cn/_next/static/chunks/app/error-aa309f479cc2acda.js)";
  assert.equal(isFastForwardedWebpackChunkTimeout(timeoutMsg, { pageAgeMs: 8203, wallElapsedMs: 8202 }), true);
  // 真实 120s 超时必须保留
  assert.equal(isFastForwardedWebpackChunkTimeout(timeoutMsg, { pageAgeMs: 120_500, wallElapsedMs: 120_500 }), false);
  // 笔记本休眠唤醒：单调时钟虽小但墙钟已超过 60s，必须保留
  assert.equal(isFastForwardedWebpackChunkTimeout(timeoutMsg, { pageAgeMs: 5_000, wallElapsedMs: 130_000 }), false);
  // 非 timeout 的 chunk 错误（missing / error）必须保留
  assert.equal(
    isFastForwardedWebpackChunkTimeout(
      "Loading chunk 9930 failed.\n(missing: https://www.gekkotech.cn/_next/static/chunks/9930.js)",
      { pageAgeMs: 426, wallElapsedMs: 426 },
    ),
    false,
  );
  assert.equal(
    isFastForwardedWebpackChunkTimeout("TypeError: undefined is not a function", { pageAgeMs: 100, wallElapsedMs: 100 }),
    false,
  );
});
