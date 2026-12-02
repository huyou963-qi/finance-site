import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  listRegisteredAdapterIds,
  readScrapeObject,
  resolveBulkAdapter,
  resolveRestAdapter,
} from "./adapterRegistry";

describe("scheduler adapterRegistry", () => {
  it("resolves REST_API priority order: primary sourceId > exact scrape > prefix scrape > generic scrape > fallback sourceId > BIS(null)", () => {
    // Primary sourceId takes precedence even if metadata has scrape
    assert.equal(
      resolveRestAdapter("eurostat", "eurostat", { provider: "nbs_cpi" })?.id,
      "rest:source:eurostat",
    );
    assert.equal(
      resolveRestAdapter("boj-time-series", "boj-time-series", null)?.id,
      "rest:source:boj-time-series",
    );

    // Exact scrape provider match
    assert.equal(
      resolveRestAdapter("nbs-cn", "nbs-cn", { provider: "nbs_cpi" })?.id,
      "rest:scrape:nbs_cpi",
    );
    assert.equal(
      resolveRestAdapter("ism-official", "ism-official", { provider: "ism_official" })?.id,
      "rest:scrape:ism_official",
    );
    assert.equal(
      resolveRestAdapter("finra", "finra", { provider: "finra_margin_debit_balances" })?.id,
      "rest:scrape:finra_margin_debit_balances",
    );

    // Prefix scrape provider match
    assert.equal(
      resolveRestAdapter("ritter", "ritter", { provider: "ritter_ipo_count_gross" })?.id,
      "rest:scrape-prefix:ritter_ipo_",
    );
    assert.equal(
      resolveRestAdapter("nfra", "nfra", { provider: "nfra_banking_monthly_assets" })?.id,
      "rest:scrape-prefix:nfra_banking_",
    );

    // Unknown scrape object falls back to generic web scrape adapter
    assert.equal(
      resolveRestAdapter("custom", "custom", { url: "https://example.com" })?.id,
      "rest:scrape:generic",
    );

    // Fallback sourceId when no scrape object
    assert.equal(
      resolveRestAdapter("treasury-fiscal-data", "treasury-fiscal-data", null)?.id,
      "rest:fallback-source:treasury-fiscal-data",
    );
    assert.equal(
      resolveRestAdapter("estat-jp", "estat-jp", null)?.id,
      "rest:fallback-source:estat-jp",
    );

    // Unmatched REST_API returns null (handled by BIS fallback)
    assert.equal(resolveRestAdapter("bis-debtcap", "bis-debtcap", null), null);
  });

  it("resolves BULK_FILE scrape providers and returns null for overview fallback", () => {
    assert.equal(
      resolveBulkAdapter({ provider: "eia_wpsr_xls" })?.id,
      "bulk:scrape:eia_wpsr_xls",
    );
    assert.equal(
      resolveBulkAdapter({ provider: "us_census_trade_detail" })?.id,
      "bulk:scrape:us_census_trade_detail",
    );
    assert.equal(resolveBulkAdapter({ provider: "unknown_bulk" }), null);
    assert.equal(resolveBulkAdapter(null), null);
  });

  it("safely reads scrape metadata object and exposes complete registry inventory", () => {
    assert.equal(readScrapeObject(null), null);
    assert.equal(readScrapeObject({ scrape: "bad" }), null);
    assert.deepEqual(readScrapeObject({ scrape: { provider: "nbs_pmi" } }), { provider: "nbs_pmi" });

    const inventory = listRegisteredAdapterIds();
    assert.ok(inventory.restSourceIds.length >= 3);
    assert.ok(inventory.restScrapeProviders.length >= 40);
    assert.ok(inventory.restScrapePrefixes.length >= 2);
    assert.ok(inventory.restFallbackSourceIds.length >= 4);
    assert.ok(inventory.bulkScrapeProviders.length >= 15);
  });
});
