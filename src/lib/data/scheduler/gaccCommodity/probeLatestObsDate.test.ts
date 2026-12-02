import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { clearGaccClientCacheForTests, probeGaccCommodityLatestObsDate } from "./client";

const fixture = (name: string) =>
  fs.readFileSync(path.join(__dirname, "fixtures", name), "utf-8");

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearGaccClientCacheForTests();
});

describe("probeGaccCommodityLatestObsDate", () => {
  it("uses current-year index when months are linked", async () => {
    globalThis.fetch = (async () =>
      new Response(fixture("gacc-monthly-index-2026-sample.html"), {
        status: 200,
        headers: { "Content-Type": "text/html" },
      })) as typeof fetch;

    const latest = await probeGaccCommodityLatestObsDate(
      new Date("2026-08-15T00:00:00Z"),
    );
    assert.equal(latest.toISOString(), "2026-07-01T00:00:00.000Z");
  });

  it("falls back to previous-year archive when current-year index has no links", async () => {
    const emptyCurrent =
      "<table><tr><td>（13）Major Export Commodities in Quantity and Value</td>" +
      "<td><span>Jan.</span><span>Feb.</span></td></tr></table>" +
      "x".repeat(2_000);
    const prior = fixture("gacc-monthly-index-2018-sample.html");
    let calls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls += 1;
      const url = String(input);
      const body = /monthly\d{4}\.html/.test(url) ? prior : emptyCurrent;
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    }) as typeof fetch;

    const latest = await probeGaccCommodityLatestObsDate(
      new Date("2019-02-01T00:00:00Z"),
    );
    assert.ok(calls >= 2, `expected at least 2 fetches, got ${calls}`);
    assert.equal(latest.toISOString(), "2018-12-01T00:00:00.000Z");
  });

  it("does not fall back when current-year fetch fails with HTTP error", async () => {
    globalThis.fetch = (async () =>
      new Response("upstream down", { status: 503 })) as typeof fetch;

    await assert.rejects(
      () => probeGaccCommodityLatestObsDate(new Date("2019-02-01T00:00:00Z")),
      /HTTP 503/,
    );
  });
});
