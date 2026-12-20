import assert from "node:assert/strict";
import test from "node:test";
import { assertAllowedEiaWorkbookUrl, fetchEiaPetroleumWorkbookHttp } from "./eiaTransport";

test("allows only EIA Petroleum Navigator XLS URLs", () => {
  assert.equal(
    assertAllowedEiaWorkbookUrl("https://www.eia.gov/dnav/pet/hist_xls/WCESTUS1w.xls").hostname,
    "www.eia.gov",
  );
  assert.equal(
    assertAllowedEiaWorkbookUrl("https://www.eia.gov/dnav/pet/hist_xls/MCRFPUS2m.xls").pathname,
    "/dnav/pet/hist_xls/MCRFPUS2m.xls",
  );
  assert.throws(
    () => assertAllowedEiaWorkbookUrl("https://example.com/dnav/pet/hist_xls/WCESTUS1w.xls"),
    /outside allowlist/,
  );
  assert.throws(
    () => assertAllowedEiaWorkbookUrl("https://www.eia.gov/other/path.xls"),
    /outside allowlist/,
  );
});

test("uses direct fetch when EIA_PROXY_URL is unset and attaches ProxyAgent when set", async () => {
  const savedProxy = process.env.EIA_PROXY_URL;
  const originalFetch = globalThis.fetch;
  try {
    delete process.env.EIA_PROXY_URL;
    let seenDispatcher: unknown = "unset";
    let seenRedirect: unknown = "unset";
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      seenDispatcher = (init as RequestInit & { dispatcher?: unknown })?.dispatcher;
      seenRedirect = init?.redirect;
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    const direct = await fetchEiaPetroleumWorkbookHttp(
      "https://www.eia.gov/dnav/pet/hist_xls/WCESTUS1w.xls",
    );
    assert.equal(direct.status, 200);
    assert.equal(seenDispatcher, undefined);
    assert.equal(seenRedirect, "error");

    process.env.EIA_PROXY_URL = "http://127.0.0.1:18080";
    const proxied = await fetchEiaPetroleumWorkbookHttp(
      "https://www.eia.gov/dnav/pet/hist_xls/WCESTUS1w.xls",
    );
    assert.equal(proxied.status, 200);
    assert.ok(seenDispatcher, "expected ProxyAgent dispatcher when EIA_PROXY_URL is set");
    assert.equal(seenRedirect, "error");
  } finally {
    globalThis.fetch = originalFetch;
    if (savedProxy === undefined) delete process.env.EIA_PROXY_URL;
    else process.env.EIA_PROXY_URL = savedProxy;
  }
});

test("fails closed on invalid EIA_PROXY_URL without leaking secrets", async () => {
  const savedProxy = process.env.EIA_PROXY_URL;
  try {
    process.env.EIA_PROXY_URL = "socks5://secret:pass@127.0.0.1:18080";
    await assert.rejects(
      fetchEiaPetroleumWorkbookHttp("https://www.eia.gov/dnav/pet/hist_xls/WCESTUS1w.xls"),
      (err: Error) => /must use http:\/\/ or https:\/\//.test(err.message) && !err.message.includes("secret"),
    );
  } finally {
    if (savedProxy === undefined) delete process.env.EIA_PROXY_URL;
    else process.env.EIA_PROXY_URL = savedProxy;
  }
});
