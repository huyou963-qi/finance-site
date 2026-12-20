/**
 * 订阅增量拉取分发注册表。
 *
 * 新 scrape.provider / REST source.id 只加本文件一行 + adapter，勿再往
 * `fetchSubscriptionIncremental.ts` 堆 if 分支。
 */
import type { SubscriptionWithRelations } from "./runSubscription";
import type { FetchIncrementalResult } from "./types";
import { Z1_PROVIDER, Z1_SOURCE_ID } from "./usPrivateCreditCatalog";

export type FetchIncrementalHandler = (
  sub: SubscriptionWithRelations,
  fetchStart: string,
) => Promise<FetchIncrementalResult>;

type MetaCodeStart = (
  metadata: unknown,
  code: string,
  fetchStart: string,
) => Promise<FetchIncrementalResult>;

type MetaCode = (metadata: unknown, code: string) => Promise<FetchIncrementalResult>;
type CodeStart = (code: string, fetchStart: string) => Promise<FetchIncrementalResult>;

function metaCodeStart(
  load: () => Promise<MetaCodeStart>,
): FetchIncrementalHandler {
  return async (sub, fetchStart) =>
    (await load())(sub.instrument.metadata, sub.instrument.code, fetchStart);
}

function metaCode(load: () => Promise<MetaCode>): FetchIncrementalHandler {
  return async (sub) => (await load())(sub.instrument.metadata, sub.instrument.code);
}

function codeStart(load: () => Promise<CodeStart>): FetchIncrementalHandler {
  return async (sub, fetchStart) => (await load())(sub.instrument.code, fetchStart);
}

/** REST：在 scrape 之前按 `source.id` 命中（eurostat / ecb / boj） */
const fetchZ1: FetchIncrementalHandler = async (sub) => {
  const { fetchFedZ1Series } = await import("./adapters/fedZ1Adapter");
  return fetchFedZ1Series(sub.sourceSeriesKey);
};

export const REST_SOURCE_ID_EARLY_HANDLERS: Readonly<Record<string, FetchIncrementalHandler>> = {
  [Z1_SOURCE_ID]: fetchZ1,
  eurostat: async (sub, fetchStart) => {
    const { fetchEurostatIncremental } = await import("./adapters/eurostatAdapter");
    return fetchEurostatIncremental(sub.instrument.code, fetchStart);
  },
  "ecb-data": async (sub, fetchStart) => {
    const { fetchEcbIncremental } = await import("./adapters/ecbAdapter");
    return fetchEcbIncremental(sub.instrument.code, fetchStart);
  },
  "boj-time-series": async (sub) => {
    const { findJpBojCoreSeries } = await import("./bojCore/catalog");
    if (findJpBojCoreSeries(sub.instrument.code)) {
      const { fetchJpBojCoreIncremental } = await import("./adapters/bojCoreAdapter");
      return fetchJpBojCoreIncremental(sub.instrument.code);
    }
    const { fetchBojIncremental } = await import("./adapters/bojAdapter");
    return fetchBojIncremental(sub.instrument.code);
  },
};

const finraMarginDebtHandler: FetchIncrementalHandler = metaCodeStart(async () => {
  const { fetchFinraMarginDebtIncremental } = await import("./adapters/finraMarginDebtAdapter");
  return fetchFinraMarginDebtIncremental;
});

const cboeIndicesHandler: FetchIncrementalHandler = metaCodeStart(async () => {
  const { fetchCboeIndicesIncremental } = await import("./adapters/cboeIndicesAdapter");
  return fetchCboeIndicesIncremental;
});

const shillerCapeHandler: FetchIncrementalHandler = metaCodeStart(async () => {
  const { fetchShillerCapeIncremental } = await import("./adapters/shillerCapeAdapter");
  return fetchShillerCapeIncremental;
});

/** REST：`metadata.scrape.provider` 精确匹配 */
export const REST_SCRAPE_PROVIDER_HANDLERS: Readonly<Record<string, FetchIncrementalHandler>> = {
  mof_budget_accounts: metaCodeStart(async () => {
    const { fetchMofBudgetAccountsIncremental } = await import("./adapters/mofBudgetAccountsAdapter");
    return fetchMofBudgetAccountsIncremental;
  }),
  market_internals_daily: metaCodeStart(async () => {
    const { fetchMarketInternalsIncremental } = await import("./adapters/marketInternalsAdapter");
    return fetchMarketInternalsIncremental;
  }),
  jp_mof_corporate_fiscal: metaCodeStart(async () => {
    const { fetchJpMofCorporateFiscalIncremental } = await import(
      "./adapters/jpMofCorporateFiscalAdapter"
    );
    return fetchJpMofCorporateFiscalIncremental;
  }),
  jp_meti_iip: metaCodeStart(async () => {
    const { fetchJpMetiIipIncremental } = await import("./adapters/jpMetiIipAdapter");
    return fetchJpMetiIipIncremental;
  }),
  jp_mhlw_monthly_labour: metaCodeStart(async () => {
    const { fetchJpMhlwMonthlyLabourIncremental } = await import(
      "./adapters/jpMhlwMonthlyLabourAdapter"
    );
    return fetchJpMhlwMonthlyLabourIncremental;
  }),
  jp_esri_consumer_confidence: metaCodeStart(async () => {
    const { fetchJpEsriConsumerConfidenceIncremental } = await import(
      "./adapters/jpEsriConsumerConfidenceAdapter"
    );
    return fetchJpEsriConsumerConfidenceIncremental;
  }),
  jp_cao_economy_watchers: metaCodeStart(async () => {
    const { fetchJpCaoEconomyWatchersIncremental } = await import(
      "./adapters/jpCaoEconomyWatchersAdapter"
    );
    return fetchJpCaoEconomyWatchersIncremental;
  }),
  jp_esri_machinery_orders: metaCodeStart(async () => {
    const { fetchJpEsriMachineryOrdersIncremental } = await import(
      "./adapters/jpEsriMachineryOrdersAdapter"
    );
    return fetchJpEsriMachineryOrdersIncremental;
  }),
  jp_esri_gdp: metaCodeStart(async () => {
    const { fetchJpEsriGdpIncremental } = await import("./adapters/jpEsriGdpAdapter");
    return fetchJpEsriGdpIncremental;
  }),
  japan_mof_jgb: codeStart(async () => {
    const { fetchJapanMofJgbIncremental } = await import("./adapters/japanMofJgbAdapter");
    return fetchJapanMofJgbIncremental;
  }),
  ism_official: metaCodeStart(async () => {
    const { fetchIsmOfficialIncremental } = await import("./adapters/ismOfficialAdapter");
    return fetchIsmOfficialIncremental;
  }),
  tradingeconomics_ism: metaCodeStart(async () => {
    const { fetchTradingEconomicsIsmIncremental } = await import(
      "./adapters/tradingEconomicsIsmAdapter"
    );
    return fetchTradingEconomicsIsmIncremental;
  }),
  tradingeconomics_ism_svc: metaCodeStart(async () => {
    const { fetchTradingEconomicsIsmSvcIncremental } = await import(
      "./adapters/tradingEconomicsIsmSvcAdapter"
    );
    return fetchTradingEconomicsIsmSvcIncremental;
  }),
  tradingeconomics_caixin_mfg_pmi: metaCodeStart(async () => {
    const { fetchTradingEconomicsCaixinPmiIncremental } = await import(
      "./adapters/tradingEconomicsCaixinPmiAdapter"
    );
    return fetchTradingEconomicsCaixinPmiIncremental;
  }),
  tradingeconomics_caixin_svc_pmi: metaCodeStart(async () => {
    const { fetchTradingEconomicsCaixinServicesPmiIncremental } = await import(
      "./adapters/tradingEconomicsCaixinServicesPmiAdapter"
    );
    return fetchTradingEconomicsCaixinServicesPmiIncremental;
  }),
  tradingeconomics_caixin_composite_pmi: metaCodeStart(async () => {
    const { fetchTradingEconomicsCaixinCompositePmiIncremental } = await import(
      "./adapters/tradingEconomicsCaixinCompositePmiAdapter"
    );
    return fetchTradingEconomicsCaixinCompositePmiIncremental;
  }),
  tradingeconomics_eurozone_composite_pmi: metaCodeStart(async () => {
    const { fetchTradingEconomicsEuroCompositePmiIncremental } = await import(
      "./adapters/tradingEconomicsEuroCompositePmiAdapter"
    );
    return fetchTradingEconomicsEuroCompositePmiIncremental;
  }),
  nyfed_recession: metaCodeStart(async () => {
    const { fetchNyFedRecessionIncremental } = await import("./adapters/nyFedRecessionAdapter");
    return fetchNyFedRecessionIncremental;
  }),
  zillow_zori: metaCodeStart(async () => {
    const { fetchZillowZoriIncremental } = await import("./adapters/zillowZoriAdapter");
    return fetchZillowZoriIncremental;
  }),
  nyfed_hhdc: async (sub) => {
    const { fetchNyFedHhdcIncremental } = await import("./adapters/nyFedHhdcAdapter");
    return fetchNyFedHhdcIncremental(sub.instrument.code);
  },
  nyfed_gscpi: metaCodeStart(async () => {
    const { fetchNyFedGscpiIncremental } = await import("./adapters/nyFedGscpiAdapter");
    return fetchNyFedGscpiIncremental;
  }),
  finra_margin_debit_balances: finraMarginDebtHandler,
  finra_margin_free_credit_cash: finraMarginDebtHandler,
  finra_margin_free_credit_margin: finraMarginDebtHandler,
  damodaran_erp: metaCodeStart(async () => {
    const { fetchDamodaranErpIncremental } = await import("./adapters/damodaranErpAdapter");
    return fetchDamodaranErpIncremental;
  }),
  cboe_vix9d: cboeIndicesHandler,
  cboe_vvix: cboeIndicesHandler,
  // multpl.com 月度表：Shiller CAPE 与标普500 PE 同一表结构，URL 取自 metadata.scrape.url
  shiller_cape: shillerCapeHandler,
  multpl_sp500_pe: shillerCapeHandler,
  yahoo_chart: metaCodeStart(async () => {
    const { fetchYahooChartIncremental } = await import("./adapters/yahooChartAdapter");
    return fetchYahooChartIncremental;
  }),
  wgc_gold_price: async (sub, fetchStart) => {
    const { fetchWgcGoldPriceIncremental } = await import("./adapters/wgcGoldPriceAdapter");
    return fetchWgcGoldPriceIncremental(sub.instrument.metadata, fetchStart);
  },
  gold_etf_holdings: async (sub, fetchStart) => {
    const { fetchGoldEtfHoldingsIncremental } = await import("./adapters/goldEtfHoldingsAdapter");
    return fetchGoldEtfHoldingsIncremental(sub.instrument.metadata, fetchStart);
  },
  nbs_pmi: metaCodeStart(async () => {
    const { fetchNbsPmiIncremental } = await import("./adapters/nbsPmiAdapter");
    return fetchNbsPmiIncremental;
  }),
  bls_ppi: async (sub, fetchStart) => {
    const { fetchBlsPpiIncremental } = await import("./adapters/blsPpiAdapter");
    return fetchBlsPpiIncremental(sub.instrument.metadata, fetchStart);
  },
  nbs_cpi: metaCodeStart(async () => {
    const { fetchNbsCpiIncremental } = await import("./adapters/nbsCpiAdapter");
    return fetchNbsCpiIncremental;
  }),
  nbs_retail: metaCodeStart(async () => {
    const { fetchNbsRetailIncremental } = await import("./adapters/nbsRetailAdapter");
    return fetchNbsRetailIncremental;
  }),
  nbs_ppi: metaCodeStart(async () => {
    const { fetchNbsPpiIncremental } = await import("./adapters/nbsPpiAdapter");
    return fetchNbsPpiIncremental;
  }),
  nbs_industrial: metaCodeStart(async () => {
    const { fetchNbsIndustrialIncremental } = await import("./adapters/nbsIndustrialAdapter");
    return fetchNbsIndustrialIncremental;
  }),
  nbs_industrial_enterprise: metaCodeStart(async () => {
    const { fetchNbsIndustrialEnterpriseIncremental } = await import(
      "./adapters/nbsIndustrialEnterpriseAdapter"
    );
    return fetchNbsIndustrialEnterpriseIncremental;
  }),
  nbs_gdp: metaCodeStart(async () => {
    const { fetchNbsGdpIncremental } = await import("./adapters/nbsGdpAdapter");
    return fetchNbsGdpIncremental;
  }),
  nbs_population: metaCodeStart(async () => {
    const { fetchNbsPopulationIncremental } = await import("./adapters/nbsPopulationAdapter");
    return fetchNbsPopulationIncremental;
  }),
  nbs_product_output: metaCodeStart(async () => {
    const { fetchNbsProductOutputIncremental } = await import("./adapters/nbsProductOutputAdapter");
    return fetchNbsProductOutputIncremental;
  }),
  nbs_fai: metaCodeStart(async () => {
    const { fetchNbsFaiIncremental } = await import("./adapters/nbsFaiAdapter");
    return fetchNbsFaiIncremental;
  }),
  nbs_realestate: metaCodeStart(async () => {
    const { fetchNbsRealEstateIncremental } = await import("./adapters/nbsRealEstateAdapter");
    return fetchNbsRealEstateIncremental;
  }),
  mof_fiscal: metaCodeStart(async () => {
    const { fetchMofFiscalIncremental } = await import("./adapters/mofFiscalAdapter");
    return fetchMofFiscalIncremental;
  }),
  pbc_monetary: metaCodeStart(async () => {
    const { fetchPbcMonetaryIncremental } = await import("./adapters/pbcMonetaryAdapter");
    return fetchPbcMonetaryIncremental;
  }),
  safe_external: metaCodeStart(async () => {
    const { fetchSafeExternalIncremental } = await import("./adapters/safeExternalAdapter");
    return fetchSafeExternalIncremental;
  }),
  mofcom_trade: metaCodeStart(async () => {
    const { fetchMofcomTradeIncremental } = await import("./adapters/mofcomTradeAdapter");
    return fetchMofcomTradeIncremental;
  }),
  gacc_commodity: metaCodeStart(async () => {
    const { fetchGaccCommodityIncremental } = await import("./adapters/gaccCommodityAdapter");
    return fetchGaccCommodityIncremental;
  }),
  tsa_passenger_volumes: metaCodeStart(async () => {
    const { fetchTsaPassengerVolumesIncremental } = await import(
      "./adapters/tsaPassengerVolumesAdapter"
    );
    return fetchTsaPassengerVolumesIncremental;
  }),
  cme_energy_settlements: metaCodeStart(async () => {
    const { fetchCmeEnergyCurveIncremental } = await import("./adapters/cmeEnergyCurveAdapter");
    return fetchCmeEnergyCurveIncremental;
  }),
  // 国交省住宅着工时系列表（e-Stat 文件区）：e-Stat DB 表一年才更新一次，见 housingStartsTimeSeries.ts
  mlit_housing_starts_ts: async (sub, fetchStart) => {
    const scrape = readScrapeObject(sub.instrument.metadata);
    const column = scrape?.column;
    const { fetchHousingStartsTimeSeries, isHousingStartsColumn } = await import(
      "./jpHousingPopulation/housingStartsTimeSeries"
    );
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

/** REST：`metadata.scrape.provider` 前缀匹配（exact 未命中时） */
export const REST_SCRAPE_PROVIDER_PREFIXES: ReadonlyArray<{
  prefix: string;
  fetch: FetchIncrementalHandler;
}> = [
  {
    prefix: "ritter_ipo_",
    fetch: metaCodeStart(async () => {
      const { fetchRitterIpoIncremental } = await import("./adapters/ritterIpoAdapter");
      return fetchRitterIpoIncremental;
    }),
  },
  {
    prefix: "nfra_banking_",
    fetch: metaCodeStart(async () => {
      const { fetchNfraBankingIncremental } = await import("./adapters/nfraBankingAdapter");
      return fetchNfraBankingIncremental;
    }),
  },
];

/** REST：有 scrape 对象但未注册 provider 时的兜底（原 web scrape 路径） */
export const REST_SCRAPE_FALLBACK: FetchIncrementalHandler = metaCodeStart(async () => {
  const { fetchWebScrapeIncremental } = await import("./adapters/webScrapeAdapter");
  return fetchWebScrapeIncremental;
});

/** REST：无 scrape 时按 `sourceId` 命中，再兜底 BIS */
export const REST_SOURCE_ID_LATE_HANDLERS: Readonly<Record<string, FetchIncrementalHandler>> = {
  "estat-jp": async (sub, fetchStart) => {
    const { fetchEStatIncremental } = await import("./adapters/eStatAdapter");
    return fetchEStatIncremental(sub.sourceSeriesKey, fetchStart, sub.instrument.metadata);
  },
  "treasury-fiscal-data": async (sub, fetchStart) => {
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
  "cftc-cot": async (sub, fetchStart) => {
    const { fetchCftcCotIncremental } = await import("./adapters/cftcCotAdapter");
    return fetchCftcCotIncremental(sub.instrument.metadata, fetchStart);
  },
  "imf-il": async (_sub, fetchStart) => {
    const { fetchImfIlGoldIncremental } = await import("./adapters/imfIlGoldAdapter");
    // 只存 IMF 原始量的公吨规整值；原 c11「百万常衡盎司」换算已退役（二次指标走指标运算）
    return fetchImfIlGoldIncremental(fetchStart, "metric_tons");
  },
};

export const REST_BIS_FALLBACK: FetchIncrementalHandler = async (sub, fetchStart) => {
  const { fetchBisIncremental } = await import("./adapters/bisAdapter");
  return fetchBisIncremental(sub.sourceSeriesKey, fetchStart);
};

/** BULK_FILE：`metadata.scrape.provider` 精确匹配 */
export const BULK_SCRAPE_PROVIDER_HANDLERS: Readonly<Record<string, FetchIncrementalHandler>> = {
  [Z1_PROVIDER]: fetchZ1,
  umich_official_csv: async () => {
    const { fetchUmichCsvIncremental } = await import("./adapters/umichCsvAdapter");
    return fetchUmichCsvIncremental();
  },
  bts_transport: async (sub) => {
    const { fetchBtsTransportIncremental } = await import("./adapters/btsTransportAdapter");
    return fetchBtsTransportIncremental(sub.sourceSeriesKey);
  },
  eia_wpsr_xls: metaCodeStart(async () => {
    const { fetchEiaWpsrIncremental } = await import("./adapters/eiaWpsrAdapter");
    return fetchEiaWpsrIncremental;
  }),
  eia_petroleum_monthly_xls: metaCodeStart(async () => {
    const { fetchEiaPetroleumMonthlyIncremental } = await import(
      "./adapters/eiaPetroleumMonthlyAdapter"
    );
    return fetchEiaPetroleumMonthlyIncremental;
  }),
  wb_cmo_pink_sheet: metaCodeStart(async () => {
    const { fetchWbCmoCrudeIncremental } = await import("./adapters/wbCmoCrudeAdapter");
    return fetchWbCmoCrudeIncremental;
  }),
  owid_oil_energy_csv: metaCodeStart(async () => {
    const { fetchOwidOilEnergyIncremental } = await import("./adapters/owidOilEnergyAdapter");
    return fetchOwidOilEnergyIncremental;
  }),
  jp_meti_retail: metaCodeStart(async () => {
    const { fetchJpMetiRetailIncremental } = await import("./adapters/jpMetiRetailAdapter");
    return fetchJpMetiRetailIncremental;
  }),
  jp_mof_reserves: metaCodeStart(async () => {
    const { fetchJpMofReservesIncremental } = await import("./adapters/jpMofReservesAdapter");
    return fetchJpMofReservesIncremental;
  }),
  jp_jnto_visitor_arrivals: metaCodeStart(async () => {
    const { fetchJpJntoVisitorArrivalsIncremental } = await import(
      "./adapters/jpJntoVisitorArrivalsAdapter"
    );
    return fetchJpJntoVisitorArrivalsIncremental;
  }),
  jp_customs_trade: metaCodeStart(async () => {
    const { fetchJpCustomsTradeIncremental } = await import("./adapters/jpCustomsTradeAdapter");
    return fetchJpCustomsTradeIncremental;
  }),
  us_census_trade_detail: metaCode(async () => {
    const { fetchUsTradeDetailIncremental } = await import("./adapters/usTradeDetailAdapter");
    return fetchUsTradeDetailIncremental;
  }),
  manheim_muvvi_official_xlsx: metaCodeStart(async () => {
    const { fetchManheimMuvviIncremental } = await import("./adapters/manheimMuvviAdapter");
    return fetchManheimMuvviIncremental;
  }),
  us_nahb_hmi: metaCodeStart(async () => {
    const { fetchNahbHmiIncremental } = await import("./adapters/usHousingOfficialAdapter");
    return fetchNahbHmiIncremental;
  }),
  us_fhfa_nmdb_outstanding: metaCodeStart(async () => {
    const { fetchFhfaNmdbIncremental } = await import("./adapters/usHousingOfficialAdapter");
    return fetchFhfaNmdbIncremental;
  }),
  us_hud_existing_home_sales: metaCodeStart(async () => {
    const { fetchHudExistingHomeSalesIncremental } = await import("./adapters/usHousingOfficialAdapter");
    return fetchHudExistingHomeSalesIncremental;
  }),
  us_housing_te_calendar: metaCodeStart(async () => {
    const { fetchUsHousingTeIncremental } = await import("./adapters/usHousingTeAdapter");
    return fetchUsHousingTeIncremental;
  }),
  jp_mof_external_position: metaCodeStart(async () => {
    const { fetchJpMofExternalPositionIncremental } = await import(
      "./adapters/jpMofExternalPositionAdapter"
    );
    return fetchJpMofExternalPositionIncremental;
  }),
  jp_mof_securities_transactions: metaCodeStart(async () => {
    const { fetchJpMofSecuritiesTransactionsIncremental } = await import(
      "./adapters/jpMofSecuritiesTransactionsAdapter"
    );
    return fetchJpMofSecuritiesTransactionsIncremental;
  }),
  jp_mof_corporate_fiscal: metaCodeStart(async () => {
    const { fetchJpMofCorporateFiscalIncremental } = await import(
      "./adapters/jpMofCorporateFiscalAdapter"
    );
    return fetchJpMofCorporateFiscalIncremental;
  }),
  jp_cycle_labor: metaCode(async () => {
    const { fetchJpCycleLaborIncremental } = await import("./adapters/jpCycleLaborAdapter");
    return fetchJpCycleLaborIncremental;
  }),
  jp_tourism_core: metaCodeStart(async () => {
    const { fetchJpTourismCoreIncremental } = await import("./adapters/jpTourismCoreAdapter");
    return fetchJpTourismCoreIncremental;
  }),
  jp_mlit_property_price: async (sub, fetchStart) => {
    const {
      fetchJpMlitPropertyPriceWorkbook,
      parseJpMlitNationalResidentialPriceIndex,
    } = await import("./jpHousingPopulation/propertyPrice");
    const points = parseJpMlitNationalResidentialPriceIndex(
      await fetchJpMlitPropertyPriceWorkbook(),
    );
    return {
      points: points.filter((point) => point.obsDate >= new Date(`${fetchStart}T00:00:00Z`)),
      sourceLatestObsDate: points.at(-1)?.obsDate ?? null,
      skippedInvalid: 0,
    };
  },
};

export function readScrapeObject(metadata: unknown): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== "object") return null;
  const scrape = (metadata as Record<string, unknown>).scrape;
  return scrape && typeof scrape === "object" ? (scrape as Record<string, unknown>) : null;
}

function resolveScrapeProvider(
  provider: unknown,
  exact: Readonly<Record<string, FetchIncrementalHandler>>,
  prefixes: ReadonlyArray<{ prefix: string; fetch: FetchIncrementalHandler }> = [],
): FetchIncrementalHandler | null {
  if (typeof provider !== "string" || !provider) return null;
  const hit = exact[provider];
  if (hit) return hit;
  for (const row of prefixes) {
    if (provider.startsWith(row.prefix)) return row.fetch;
  }
  return null;
}

/** REST_API 分发：保持原 if 链顺序（early source.id → scrape → late sourceId → BIS） */
export function resolveRestFetchIncremental(
  sub: SubscriptionWithRelations,
): FetchIncrementalHandler {
  const early = REST_SOURCE_ID_EARLY_HANDLERS[sub.source.id];
  if (early) return early;

  const scrapeObj = readScrapeObject(sub.instrument.metadata);
  if (scrapeObj) {
    return (
      resolveScrapeProvider(
        scrapeObj.provider,
        REST_SCRAPE_PROVIDER_HANDLERS,
        REST_SCRAPE_PROVIDER_PREFIXES,
      ) ?? REST_SCRAPE_FALLBACK
    );
  }

  return REST_SOURCE_ID_LATE_HANDLERS[sub.sourceId] ?? REST_BIS_FALLBACK;
}

/** BULK_FILE 分发：scrape.provider → overview 兜底（兜底在调用方） */
export function resolveBulkFetchIncremental(
  sub: SubscriptionWithRelations,
): FetchIncrementalHandler | null {
  if (sub.sourceId === Z1_SOURCE_ID) return fetchZ1;
  const scrapeObj = readScrapeObject(sub.instrument.metadata);
  if (!scrapeObj) return null;
  return resolveScrapeProvider(scrapeObj.provider, BULK_SCRAPE_PROVIDER_HANDLERS);
}

/** 测试 / 架构守卫：已注册的精确 scrape.provider 键 */
export function listedScrapeProviders(): {
  restExact: string[];
  restPrefixes: string[];
  bulkExact: string[];
} {
  return {
    restExact: Object.keys(REST_SCRAPE_PROVIDER_HANDLERS).sort(),
    restPrefixes: REST_SCRAPE_PROVIDER_PREFIXES.map((row) => row.prefix),
    bulkExact: Object.keys(BULK_SCRAPE_PROVIDER_HANDLERS).sort(),
  };
}
