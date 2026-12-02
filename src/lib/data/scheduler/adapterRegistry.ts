import type { SubscriptionWithRelations } from "./runSubscription";
import type { FetchIncrementalResult } from "./types";

export type AdapterDispatchContext = {
  sub: SubscriptionWithRelations;
  fetchStart: string;
  scrape: Record<string, unknown> | null;
};

export type AdapterHandler = (ctx: AdapterDispatchContext) => Promise<FetchIncrementalResult>;

export type ResolvedAdapter = {
  id: string;
  handler: AdapterHandler;
};

export function readScrapeObject(metadata: unknown): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== "object") return null;
  const scrape = (metadata as Record<string, unknown>).scrape;
  return scrape && typeof scrape === "object" ? (scrape as Record<string, unknown>) : null;
}

const fetchFinraMarginDebt: AdapterHandler = async ({ sub, fetchStart }) => {
  const { fetchFinraMarginDebtIncremental } = await import("./adapters/finraMarginDebtAdapter");
  return fetchFinraMarginDebtIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
};

const fetchCboeIndices: AdapterHandler = async ({ sub, fetchStart }) => {
  const { fetchCboeIndicesIncremental } = await import("./adapters/cboeIndicesAdapter");
  return fetchCboeIndicesIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
};

// multpl.com 月度表：Shiller CAPE 与标普500 PE 同一表结构，URL 取自 metadata.scrape.url
const fetchShillerOrMultpl: AdapterHandler = async ({ sub, fetchStart }) => {
  const { fetchShillerCapeIncremental } = await import("./adapters/shillerCapeAdapter");
  return fetchShillerCapeIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
};

/** REST_API：按 source.id 优先路由（优先于 metadata.scrape） */
export const REST_SOURCE_ID_HANDLERS: Readonly<Record<string, AdapterHandler>> = {
  eurostat: async ({ sub, fetchStart }) => {
    const { fetchEurostatIncremental } = await import("./adapters/eurostatAdapter");
    return fetchEurostatIncremental(sub.instrument.code, fetchStart);
  },
  "ecb-data": async ({ sub, fetchStart }) => {
    const { fetchEcbIncremental } = await import("./adapters/ecbAdapter");
    return fetchEcbIncremental(sub.instrument.code, fetchStart);
  },
  "boj-time-series": async ({ sub }) => {
    const { findJpBojCoreSeries } = await import("./bojCore/catalog");
    if (findJpBojCoreSeries(sub.instrument.code)) {
      const { fetchJpBojCoreIncremental } = await import("./adapters/bojCoreAdapter");
      return fetchJpBojCoreIncremental(sub.instrument.code);
    }
    const { fetchBojIncremental } = await import("./adapters/bojAdapter");
    return fetchBojIncremental(sub.instrument.code);
  },
};

/** REST_API：按 metadata.scrape.provider 精确路由 */
export const REST_SCRAPE_PROVIDER_HANDLERS: Readonly<Record<string, AdapterHandler>> = {
  mof_budget_accounts: async ({ sub, fetchStart }) => {
    const { fetchMofBudgetAccountsIncremental } = await import("./adapters/mofBudgetAccountsAdapter");
    return fetchMofBudgetAccountsIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  market_internals_daily: async ({ sub, fetchStart }) => {
    const { fetchMarketInternalsIncremental } = await import("./adapters/marketInternalsAdapter");
    return fetchMarketInternalsIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_mof_corporate_fiscal: async ({ sub, fetchStart }) => {
    const { fetchJpMofCorporateFiscalIncremental } = await import("./adapters/jpMofCorporateFiscalAdapter");
    return fetchJpMofCorporateFiscalIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_meti_iip: async ({ sub, fetchStart }) => {
    const { fetchJpMetiIipIncremental } = await import("./adapters/jpMetiIipAdapter");
    return fetchJpMetiIipIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_mhlw_monthly_labour: async ({ sub, fetchStart }) => {
    const { fetchJpMhlwMonthlyLabourIncremental } = await import("./adapters/jpMhlwMonthlyLabourAdapter");
    return fetchJpMhlwMonthlyLabourIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_esri_consumer_confidence: async ({ sub, fetchStart }) => {
    const { fetchJpEsriConsumerConfidenceIncremental } = await import("./adapters/jpEsriConsumerConfidenceAdapter");
    return fetchJpEsriConsumerConfidenceIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_cao_economy_watchers: async ({ sub, fetchStart }) => {
    const { fetchJpCaoEconomyWatchersIncremental } = await import("./adapters/jpCaoEconomyWatchersAdapter");
    return fetchJpCaoEconomyWatchersIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_esri_machinery_orders: async ({ sub, fetchStart }) => {
    const { fetchJpEsriMachineryOrdersIncremental } = await import("./adapters/jpEsriMachineryOrdersAdapter");
    return fetchJpEsriMachineryOrdersIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_esri_gdp: async ({ sub, fetchStart }) => {
    const { fetchJpEsriGdpIncremental } = await import("./adapters/jpEsriGdpAdapter");
    return fetchJpEsriGdpIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  japan_mof_jgb: async ({ sub, fetchStart }) => {
    const { fetchJapanMofJgbIncremental } = await import("./adapters/japanMofJgbAdapter");
    return fetchJapanMofJgbIncremental(sub.instrument.code, fetchStart);
  },
  ism_official: async ({ sub, fetchStart }) => {
    const { fetchIsmOfficialIncremental } = await import("./adapters/ismOfficialAdapter");
    return fetchIsmOfficialIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  tradingeconomics_ism: async ({ sub, fetchStart }) => {
    const { fetchTradingEconomicsIsmIncremental } = await import("./adapters/tradingEconomicsIsmAdapter");
    return fetchTradingEconomicsIsmIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  tradingeconomics_ism_svc: async ({ sub, fetchStart }) => {
    const { fetchTradingEconomicsIsmSvcIncremental } = await import("./adapters/tradingEconomicsIsmSvcAdapter");
    return fetchTradingEconomicsIsmSvcIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  tradingeconomics_caixin_mfg_pmi: async ({ sub, fetchStart }) => {
    const { fetchTradingEconomicsCaixinPmiIncremental } = await import("./adapters/tradingEconomicsCaixinPmiAdapter");
    return fetchTradingEconomicsCaixinPmiIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  tradingeconomics_eurozone_composite_pmi: async ({ sub, fetchStart }) => {
    const { fetchTradingEconomicsEuroCompositePmiIncremental } = await import(
      "./adapters/tradingEconomicsEuroCompositePmiAdapter"
    );
    return fetchTradingEconomicsEuroCompositePmiIncremental(
      sub.instrument.metadata,
      sub.instrument.code,
      fetchStart,
    );
  },
  nyfed_recession: async ({ sub, fetchStart }) => {
    const { fetchNyFedRecessionIncremental } = await import("./adapters/nyFedRecessionAdapter");
    return fetchNyFedRecessionIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  zillow_zori: async ({ sub, fetchStart }) => {
    const { fetchZillowZoriIncremental } = await import("./adapters/zillowZoriAdapter");
    return fetchZillowZoriIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  nyfed_hhdc: async ({ sub }) => {
    const { fetchNyFedHhdcIncremental } = await import("./adapters/nyFedHhdcAdapter");
    return fetchNyFedHhdcIncremental(sub.instrument.code);
  },
  nyfed_gscpi: async ({ sub, fetchStart }) => {
    const { fetchNyFedGscpiIncremental } = await import("./adapters/nyFedGscpiAdapter");
    return fetchNyFedGscpiIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  finra_margin_debit_balances: fetchFinraMarginDebt,
  finra_margin_free_credit_cash: fetchFinraMarginDebt,
  finra_margin_free_credit_margin: fetchFinraMarginDebt,
  damodaran_erp: async ({ sub, fetchStart }) => {
    const { fetchDamodaranErpIncremental } = await import("./adapters/damodaranErpAdapter");
    return fetchDamodaranErpIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  cboe_vix9d: fetchCboeIndices,
  cboe_vvix: fetchCboeIndices,
  shiller_cape: fetchShillerOrMultpl,
  multpl_sp500_pe: fetchShillerOrMultpl,
  yahoo_chart: async ({ sub, fetchStart }) => {
    const { fetchYahooChartIncremental } = await import("./adapters/yahooChartAdapter");
    return fetchYahooChartIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  wgc_gold_price: async ({ sub, fetchStart }) => {
    const { fetchWgcGoldPriceIncremental } = await import("./adapters/wgcGoldPriceAdapter");
    return fetchWgcGoldPriceIncremental(sub.instrument.metadata, fetchStart);
  },
  gold_etf_holdings: async ({ sub, fetchStart }) => {
    const { fetchGoldEtfHoldingsIncremental } = await import("./adapters/goldEtfHoldingsAdapter");
    return fetchGoldEtfHoldingsIncremental(sub.instrument.metadata, fetchStart);
  },
  nbs_pmi: async ({ sub, fetchStart }) => {
    const { fetchNbsPmiIncremental } = await import("./adapters/nbsPmiAdapter");
    return fetchNbsPmiIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  bls_ppi: async ({ sub, fetchStart }) => {
    const { fetchBlsPpiIncremental } = await import("./adapters/blsPpiAdapter");
    return fetchBlsPpiIncremental(sub.instrument.metadata, fetchStart);
  },
  nbs_cpi: async ({ sub, fetchStart }) => {
    const { fetchNbsCpiIncremental } = await import("./adapters/nbsCpiAdapter");
    return fetchNbsCpiIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  nbs_retail: async ({ sub, fetchStart }) => {
    const { fetchNbsRetailIncremental } = await import("./adapters/nbsRetailAdapter");
    return fetchNbsRetailIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  nbs_ppi: async ({ sub, fetchStart }) => {
    const { fetchNbsPpiIncremental } = await import("./adapters/nbsPpiAdapter");
    return fetchNbsPpiIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  nbs_industrial: async ({ sub, fetchStart }) => {
    const { fetchNbsIndustrialIncremental } = await import("./adapters/nbsIndustrialAdapter");
    return fetchNbsIndustrialIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  nbs_gdp: async ({ sub, fetchStart }) => {
    const { fetchNbsGdpIncremental } = await import("./adapters/nbsGdpAdapter");
    return fetchNbsGdpIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  nbs_fai: async ({ sub, fetchStart }) => {
    const { fetchNbsFaiIncremental } = await import("./adapters/nbsFaiAdapter");
    return fetchNbsFaiIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  nbs_realestate: async ({ sub, fetchStart }) => {
    const { fetchNbsRealEstateIncremental } = await import("./adapters/nbsRealEstateAdapter");
    return fetchNbsRealEstateIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  mof_fiscal: async ({ sub, fetchStart }) => {
    const { fetchMofFiscalIncremental } = await import("./adapters/mofFiscalAdapter");
    return fetchMofFiscalIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  pbc_monetary: async ({ sub, fetchStart }) => {
    const { fetchPbcMonetaryIncremental } = await import("./adapters/pbcMonetaryAdapter");
    return fetchPbcMonetaryIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  safe_external: async ({ sub, fetchStart }) => {
    const { fetchSafeExternalIncremental } = await import("./adapters/safeExternalAdapter");
    return fetchSafeExternalIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  mofcom_trade: async ({ sub, fetchStart }) => {
    const { fetchMofcomTradeIncremental } = await import("./adapters/mofcomTradeAdapter");
    return fetchMofcomTradeIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  gacc_commodity: async ({ sub, fetchStart }) => {
    const { fetchGaccCommodityIncremental } = await import("./adapters/gaccCommodityAdapter");
    return fetchGaccCommodityIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  tsa_passenger_volumes: async ({ sub, fetchStart }) => {
    const { fetchTsaPassengerVolumesIncremental } = await import("./adapters/tsaPassengerVolumesAdapter");
    return fetchTsaPassengerVolumesIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  // 国交省住宅着工时系列表（e-Stat 文件区）：e-Stat DB 表一年才更新一次，见 housingStartsTimeSeries.ts
  mlit_housing_starts_ts: async ({ scrape, fetchStart }) => {
    const { fetchHousingStartsTimeSeries, isHousingStartsColumn } = await import(
      "./jpHousingPopulation/housingStartsTimeSeries"
    );
    const column = scrape?.column;
    if (!isHousingStartsColumn(column)) {
      throw new Error(`mlit_housing_starts_ts：未知列 ${String(column)}`);
    }
    const all = (await fetchHousingStartsTimeSeries())[column];
    const from = new Date(`${fetchStart}T00:00:00Z`);
    return {
      points: all.filter((p) => p.obsDate >= from),
      sourceLatestObsDate: all.at(-1)?.obsDate ?? null,
      skippedInvalid: 0,
    };
  },
};

/** REST_API：按 metadata.scrape.provider 前缀路由 */
export const REST_SCRAPE_PREFIX_HANDLERS: ReadonlyArray<{
  prefix: string;
  handler: AdapterHandler;
}> = [
  {
    prefix: "ritter_ipo_",
    handler: async ({ sub, fetchStart }) => {
      const { fetchRitterIpoIncremental } = await import("./adapters/ritterIpoAdapter");
      return fetchRitterIpoIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    },
  },
  {
    prefix: "nfra_banking_",
    handler: async ({ sub, fetchStart }) => {
      const { fetchNfraBankingIncremental } = await import("./adapters/nfraBankingAdapter");
      return fetchNfraBankingIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    },
  },
];

const restGenericWebScrapeHandler: AdapterHandler = async ({ sub, fetchStart }) => {
  const { fetchWebScrapeIncremental } = await import("./adapters/webScrapeAdapter");
  return fetchWebScrapeIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
};

/** REST_API：无 metadata.scrape 时按 sub.sourceId 路由 */
export const REST_FALLBACK_SOURCE_ID_HANDLERS: Readonly<Record<string, AdapterHandler>> = {
  "estat-jp": async ({ sub, fetchStart }) => {
    const { fetchEStatIncremental } = await import("./adapters/eStatAdapter");
    return fetchEStatIncremental(sub.sourceSeriesKey, fetchStart, sub.instrument.metadata);
  },
  "treasury-fiscal-data": async ({ sub, fetchStart }) => {
    if (sub.sourceSeriesKey.startsWith("raw:")) {
      const { fetchFiscalRawIncremental } = await import("./usFiscalFoundation/raw");
      return fetchFiscalRawIncremental(sub.sourceSeriesKey, fetchStart);
    }
    const { fiscalTreasuryCompositeSpec, fetchTreasuryCompositeIncremental } = await import(
      "./fiscalTreasuryComposite"
    );
    const treasuryComposite = fiscalTreasuryCompositeSpec(sub.instrument.code);
    if (treasuryComposite) {
      return fetchTreasuryCompositeIncremental(treasuryComposite, fetchStart);
    }
    const { fetchTreasuryFiscalIncremental } = await import("./adapters/treasuryFiscalDataAdapter");
    return fetchTreasuryFiscalIncremental(sub.sourceSeriesKey, fetchStart);
  },
  "cftc-cot": async ({ sub, fetchStart }) => {
    const { fetchCftcCotIncremental } = await import("./adapters/cftcCotAdapter");
    return fetchCftcCotIncremental(sub.instrument.metadata, fetchStart);
  },
  "imf-il": async ({ fetchStart }) => {
    const { fetchImfIlGoldIncremental } = await import("./adapters/imfIlGoldAdapter");
    // 只存 IMF 原始量的公吨规整值；原 c11「百万常衡盎司」换算已退役（二次指标走指标运算）
    return fetchImfIlGoldIncremental(fetchStart, "metric_tons");
  },
};

/** BULK_FILE：按 metadata.scrape.provider 精确路由 */
export const BULK_SCRAPE_PROVIDER_HANDLERS: Readonly<Record<string, AdapterHandler>> = {
  umich_official_csv: async () => {
    const { fetchUmichCsvIncremental } = await import("./adapters/umichCsvAdapter");
    return fetchUmichCsvIncremental();
  },
  bts_transport: async ({ sub }) => {
    const { fetchBtsTransportIncremental } = await import("./adapters/btsTransportAdapter");
    return fetchBtsTransportIncremental(sub.sourceSeriesKey);
  },
  eia_wpsr_xls: async ({ sub, fetchStart }) => {
    const { fetchEiaWpsrIncremental } = await import("./adapters/eiaWpsrAdapter");
    return fetchEiaWpsrIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_meti_retail: async ({ sub, fetchStart }) => {
    const { fetchJpMetiRetailIncremental } = await import("./adapters/jpMetiRetailAdapter");
    return fetchJpMetiRetailIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_mof_reserves: async ({ sub, fetchStart }) => {
    const { fetchJpMofReservesIncremental } = await import("./adapters/jpMofReservesAdapter");
    return fetchJpMofReservesIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_jnto_visitor_arrivals: async ({ sub, fetchStart }) => {
    const { fetchJpJntoVisitorArrivalsIncremental } = await import("./adapters/jpJntoVisitorArrivalsAdapter");
    return fetchJpJntoVisitorArrivalsIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_customs_trade: async ({ sub, fetchStart }) => {
    const { fetchJpCustomsTradeIncremental } = await import("./adapters/jpCustomsTradeAdapter");
    return fetchJpCustomsTradeIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  us_census_trade_detail: async ({ sub }) => {
    const { fetchUsTradeDetailIncremental } = await import("./adapters/usTradeDetailAdapter");
    return fetchUsTradeDetailIncremental(sub.instrument.metadata, sub.instrument.code);
  },
  manheim_muvvi_official_xlsx: async ({ sub, fetchStart }) => {
    const { fetchManheimMuvviIncremental } = await import("./adapters/manheimMuvviAdapter");
    return fetchManheimMuvviIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_mof_external_position: async ({ sub, fetchStart }) => {
    const { fetchJpMofExternalPositionIncremental } = await import("./adapters/jpMofExternalPositionAdapter");
    return fetchJpMofExternalPositionIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_mof_securities_transactions: async ({ sub, fetchStart }) => {
    const { fetchJpMofSecuritiesTransactionsIncremental } = await import(
      "./adapters/jpMofSecuritiesTransactionsAdapter"
    );
    return fetchJpMofSecuritiesTransactionsIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_mof_corporate_fiscal: async ({ sub, fetchStart }) => {
    const { fetchJpMofCorporateFiscalIncremental } = await import("./adapters/jpMofCorporateFiscalAdapter");
    return fetchJpMofCorporateFiscalIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
  },
  jp_cycle_labor: async ({ sub }) => {
    const { fetchJpCycleLaborIncremental } = await import("./adapters/jpCycleLaborAdapter");
    return fetchJpCycleLaborIncremental(sub.instrument.metadata, sub.instrument.code);
  },
  jp_tourism_core: async ({ sub }) => {
    const { fetchJpTourismCoreIncremental } = await import("./adapters/jpTourismCoreAdapter");
    return fetchJpTourismCoreIncremental(sub.instrument.metadata, sub.instrument.code);
  },
  jp_mlit_property_price: async ({ fetchStart }) => {
    const { fetchJpMlitPropertyPriceWorkbook, parseJpMlitNationalResidentialPriceIndex } = await import(
      "./jpHousingPopulation/propertyPrice"
    );
    const points = parseJpMlitNationalResidentialPriceIndex(await fetchJpMlitPropertyPriceWorkbook());
    const from = new Date(`${fetchStart}T00:00:00Z`);
    return {
      points: points.filter((point) => point.obsDate >= from),
      sourceLatestObsDate: points.at(-1)?.obsDate ?? null,
      skippedInvalid: 0,
    };
  },
};

export function resolveRestAdapter(
  sourceId: string,
  subscriptionSourceId: string,
  scrape: Record<string, unknown> | null,
): ResolvedAdapter | null {
  const byPrimarySource = REST_SOURCE_ID_HANDLERS[sourceId];
  if (byPrimarySource) {
    return { id: `rest:source:${sourceId}`, handler: byPrimarySource };
  }
  if (scrape) {
    const provider = typeof scrape.provider === "string" ? scrape.provider : "";
    if (provider && REST_SCRAPE_PROVIDER_HANDLERS[provider]) {
      return { id: `rest:scrape:${provider}`, handler: REST_SCRAPE_PROVIDER_HANDLERS[provider]! };
    }
    if (provider) {
      const prefixHit = REST_SCRAPE_PREFIX_HANDLERS.find((entry) => provider.startsWith(entry.prefix));
      if (prefixHit) {
        return { id: `rest:scrape-prefix:${prefixHit.prefix}`, handler: prefixHit.handler };
      }
    }
    return { id: "rest:scrape:generic", handler: restGenericWebScrapeHandler };
  }
  const byFallbackSource = REST_FALLBACK_SOURCE_ID_HANDLERS[subscriptionSourceId];
  if (byFallbackSource) {
    return { id: `rest:fallback-source:${subscriptionSourceId}`, handler: byFallbackSource };
  }
  return null;
}

export function resolveBulkAdapter(scrape: Record<string, unknown> | null): ResolvedAdapter | null {
  const provider = typeof scrape?.provider === "string" ? scrape.provider : "";
  if (!provider) return null;
  const handler = BULK_SCRAPE_PROVIDER_HANDLERS[provider];
  return handler ? { id: `bulk:scrape:${provider}`, handler } : null;
}

export function listRegisteredAdapterIds() {
  return {
    restSourceIds: Object.keys(REST_SOURCE_ID_HANDLERS),
    restScrapeProviders: Object.keys(REST_SCRAPE_PROVIDER_HANDLERS),
    restScrapePrefixes: REST_SCRAPE_PREFIX_HANDLERS.map((entry) => entry.prefix),
    restFallbackSourceIds: Object.keys(REST_FALLBACK_SOURCE_ID_HANDLERS),
    bulkScrapeProviders: Object.keys(BULK_SCRAPE_PROVIDER_HANDLERS),
  };
}
