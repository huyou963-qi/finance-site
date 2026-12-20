import assert from "node:assert/strict";
import { SourceAdapterKind } from "@prisma/client";
import { describe, it } from "node:test";
import {
  BULK_SCRAPE_PROVIDER_HANDLERS,
  REST_BIS_FALLBACK,
  REST_SCRAPE_FALLBACK,
  REST_SCRAPE_PROVIDER_HANDLERS,
  REST_SCRAPE_PROVIDER_PREFIXES,
  REST_SOURCE_ID_EARLY_HANDLERS,
  REST_SOURCE_ID_LATE_HANDLERS,
  listedScrapeProviders,
  resolveBulkFetchIncremental,
  resolveRestFetchIncremental,
} from "./fetchIncrementalRegistry";
import type { SubscriptionWithRelations } from "./runSubscription";

function stubSub(partial: {
  adapterKind?: SourceAdapterKind;
  sourceId?: string;
  sourceDotId?: string;
  provider?: string;
  code?: string;
}): SubscriptionWithRelations {
  const sourceId = partial.sourceId ?? partial.sourceDotId ?? "unknown";
  return {
    id: "sub",
    sourceId,
    sourceSeriesKey: "SERIES",
    instrumentId: "inst",
    enabled: true,
    releaseRule: {},
    releasePackageId: null,
    nextRunAt: null,
    lastSuccessAt: null,
    lastError: null,
    revisionLookback: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    instrument: {
      id: "inst",
      code: partial.code ?? "TEST",
      name: "Test",
      metadata: partial.provider ? { scrape: { provider: partial.provider } } : {},
    },
    source: {
      id: partial.sourceDotId ?? sourceId,
      name: "src",
      adapterKind: partial.adapterKind ?? SourceAdapterKind.REST_API,
      rateLimit: { minIntervalMs: 0 },
      config: {},
    },
    releasePackage: null,
  } as unknown as SubscriptionWithRelations;
}

describe("fetchIncrementalRegistry", () => {
  it("lists stable exact scrape providers for REST and BULK", () => {
    const listed = listedScrapeProviders();
    assert.ok(listed.restExact.includes("nbs_cpi"));
    assert.ok(listed.restExact.includes("gacc_commodity"));
    assert.ok(listed.restExact.includes("ism_official"));
    assert.ok(listed.restExact.includes("cme_energy_settlements"));
    assert.ok(listed.bulkExact.includes("eia_wpsr_xls"));
    assert.ok(listed.bulkExact.includes("eia_petroleum_monthly_xls"));
    assert.ok(listed.bulkExact.includes("wb_cmo_pink_sheet"));
    assert.ok(listed.bulkExact.includes("owid_oil_energy_csv"));
    assert.ok(listed.bulkExact.includes("manheim_muvvi_official_xlsx"));
    assert.ok(listed.bulkExact.includes("us_nahb_hmi"));
    assert.ok(listed.bulkExact.includes("us_fhfa_nmdb_outstanding"));
    assert.ok(listed.bulkExact.includes("us_hud_existing_home_sales"));
    assert.deepEqual(listed.restPrefixes, ["ritter_ipo_", "nfra_banking_"]);
  });

  it("resolves REST early source.id before scrape providers", () => {
    const withScrape = stubSub({
      sourceDotId: "eurostat",
      provider: "nbs_cpi",
    });
    assert.equal(
      resolveRestFetchIncremental(withScrape),
      REST_SOURCE_ID_EARLY_HANDLERS.eurostat,
    );
  });

  it("resolves REST exact and prefix scrape providers", () => {
    assert.equal(
      resolveRestFetchIncremental(stubSub({ provider: "nbs_realestate" })),
      REST_SCRAPE_PROVIDER_HANDLERS.nbs_realestate,
    );
    assert.equal(
      resolveRestFetchIncremental(stubSub({ provider: "ritter_ipo_count_gross" })),
      REST_SCRAPE_PROVIDER_PREFIXES[0]!.fetch,
    );
    assert.equal(
      resolveRestFetchIncremental(stubSub({ provider: "nfra_banking_monthly_assets" })),
      REST_SCRAPE_PROVIDER_PREFIXES[1]!.fetch,
    );
  });

  it("falls back to web scrape when scrape exists but provider unknown", () => {
    assert.equal(
      resolveRestFetchIncremental(stubSub({ provider: "totally_unknown_provider" })),
      REST_SCRAPE_FALLBACK,
    );
  });

  it("resolves REST late sourceId then BIS when no scrape", () => {
    assert.equal(
      resolveRestFetchIncremental(stubSub({ sourceId: "cftc-cot" })),
      REST_SOURCE_ID_LATE_HANDLERS["cftc-cot"],
    );
    assert.equal(
      resolveRestFetchIncremental(stubSub({ sourceId: "bis-something" })),
      REST_BIS_FALLBACK,
    );
  });

  it("resolves BULK scrape providers and returns null for overview fallback", () => {
    assert.equal(
      resolveBulkFetchIncremental(stubSub({ provider: "jp_meti_retail" })),
      BULK_SCRAPE_PROVIDER_HANDLERS.jp_meti_retail,
    );
    assert.equal(resolveBulkFetchIncremental(stubSub({})), null);
  });

  it("shares handler identity for multi-key scrape providers", () => {
    assert.equal(
      REST_SCRAPE_PROVIDER_HANDLERS.cboe_vix9d,
      REST_SCRAPE_PROVIDER_HANDLERS.cboe_vvix,
    );
    assert.equal(
      REST_SCRAPE_PROVIDER_HANDLERS.shiller_cape,
      REST_SCRAPE_PROVIDER_HANDLERS.multpl_sp500_pe,
    );
    assert.equal(
      REST_SCRAPE_PROVIDER_HANDLERS.finra_margin_debit_balances,
      REST_SCRAPE_PROVIDER_HANDLERS.finra_margin_free_credit_cash,
    );
    assert.equal(
      REST_SCRAPE_PROVIDER_HANDLERS.finra_margin_debit_balances,
      REST_SCRAPE_PROVIDER_HANDLERS.finra_margin_free_credit_margin,
    );
  });
});
