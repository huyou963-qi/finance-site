import { ProxyAgent } from "undici";

let cachedUrl: string | undefined;
let cachedAgent: ProxyAgent | undefined;

/**
 * Shared HK → Synology HTTP CONNECT transport for audited EIA Petroleum Navigator
 * XLS workbooks (`https://www.eia.gov/dnav/pet/hist_xls/*.xls`).
 *
 * Opt-in via `EIA_PROXY_URL`. Fail closed: never mask a broken tunnel by retrying
 * direct, and never log proxy URLs or credentials in error messages.
 */
function eiaProxyAgent(): ProxyAgent | undefined {
  const configured = process.env.EIA_PROXY_URL?.trim();
  if (!configured) return undefined;
  let proxy: URL;
  try {
    proxy = new URL(configured);
  } catch {
    throw new Error("EIA_PROXY_URL must be an http(s) proxy URL");
  }
  if (!["http:", "https:"].includes(proxy.protocol)) {
    throw new Error("EIA_PROXY_URL must use http:// or https://");
  }
  if (cachedUrl !== proxy.href || !cachedAgent) {
    if (cachedAgent) void cachedAgent.close().catch(() => undefined);
    cachedAgent = new ProxyAgent(proxy.href);
    cachedUrl = proxy.href;
  }
  return cachedAgent;
}

export function assertAllowedEiaWorkbookUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error("EIA workbook transport: invalid URL");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "www.eia.gov" ||
    !url.pathname.startsWith("/dnav/pet/hist_xls/") ||
    !url.pathname.endsWith(".xls")
  ) {
    throw new Error("EIA workbook transport: URL outside allowlist");
  }
  return url;
}

export async function fetchEiaPetroleumWorkbookHttp(input: string): Promise<Response> {
  const url = assertAllowedEiaWorkbookUrl(input);
  const agent = eiaProxyAgent();
  const init: RequestInit = {
    headers: {
      "User-Agent": process.env.EIA_USER_AGENT?.trim() || "finance-site-data-scheduler/1.0",
      Accept: "application/vnd.ms-excel,application/octet-stream;q=0.9,*/*;q=0.1",
    },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  };
  if (!agent) return fetch(url.href, init);
  try {
    return await fetch(url.href, { ...init, dispatcher: agent } as RequestInit);
  } catch {
    throw new Error(
      "EIA official workbook proxy request failed (timeout, cancellation or tunnel unavailable)",
    );
  }
}
