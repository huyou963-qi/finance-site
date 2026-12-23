/** 广告 SDK 的已知空填充结果；必须同时匹配代码与完整消息，不能吞掉普通业务异常。 */
export function isEmptyAdResponse(reason: unknown): boolean {
  let value = reason;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return false; }
  }
  if (!value || typeof value !== "object" || value instanceof Error) return false;
  const { code, message } = value as { code?: unknown; message?: unknown };
  return code === 30005 && typeof message === "string" &&
    /^Ad loaded,\s*but response or ad data is empty,\s*and reqId is\s*:\s*[a-f0-9]{32}\s*$/i.test(message);
}

/** 只按抛错位置识别插件错误；堆栈后续出现插件不能证明本站错误来自插件。 */
export function isExtensionScriptError(filename?: string, stack?: string): boolean {
  if (filename) return /^(?:chrome-extension|moz-extension|safari-web-extension):\/\//i.test(filename);
  const frame = stack?.split("\n").find((line) => /^\s*at\s|@[\w-]+:\/\//.test(line));
  return /(?:@|\(|\bat\s+)(?:chrome-extension|moz-extension|safari-web-extension):\/\//i.test(frame ?? "");
}

/** Next 在 pagehide 时取消 RSC 请求；页面仍活跃时的 AbortError 必须保留。 */
export function isPageExitAbort(reason: unknown, pageExiting: boolean): boolean {
  return pageExiting && reason !== null && typeof reason === "object" &&
    "name" in reason && reason.name === "AbortError";
}

/**
 * webpack 默认 chunkLoadTimeout 为 120s（Next.js 未缩短该值）。
 * 自动化扫描器/无头沙箱使用虚拟时钟快进 setTimeout 时，会在页面仅存活几秒时触发
 * `Loading chunk ... failed. (timeout: ...)`。只有当单调时钟（performance.now）与
 * 墙钟（Date.now - performance.timeOrigin）同时远小于 120s（< 60s）时才判定为快进噪音，
 * 以免误杀笔记本休眠唤醒后产生的真实超时。
 */
const WEBPACK_CHUNK_TIMEOUT_MIN_ELAPSED_MS = 60_000;
const WEBPACK_CHUNK_TIMEOUT_RE = /Loading (?:CSS )?chunk .+? failed\.\s*\(timeout:/i;

export function isFastForwardedWebpackChunkTimeout(
  message: string,
  timing?: { pageAgeMs?: number; wallElapsedMs?: number },
): boolean {
  if (!WEBPACK_CHUNK_TIMEOUT_RE.test(message)) return false;
  let pageAgeMs = timing?.pageAgeMs;
  let wallElapsedMs = timing?.wallElapsedMs;
  if (pageAgeMs === undefined || wallElapsedMs === undefined) {
    if (typeof performance === "undefined" || typeof performance.now !== "function") return false;
    if (pageAgeMs === undefined) pageAgeMs = performance.now();
    if (wallElapsedMs === undefined) {
      if (typeof performance.timeOrigin !== "number" || !Number.isFinite(performance.timeOrigin)) {
        return false;
      }
      wallElapsedMs = Math.abs(Date.now() - performance.timeOrigin);
    }
  }
  return (
    Number.isFinite(pageAgeMs) &&
    Number.isFinite(wallElapsedMs) &&
    pageAgeMs >= 0 &&
    pageAgeMs < WEBPACK_CHUNK_TIMEOUT_MIN_ELAPSED_MS &&
    wallElapsedMs < WEBPACK_CHUNK_TIMEOUT_MIN_ELAPSED_MS
  );
}
