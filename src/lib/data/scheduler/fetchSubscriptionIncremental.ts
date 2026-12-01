import { SourceAdapterKind, type DataSource } from "@prisma/client";
import { fetchBisIncremental } from "./adapters/bisAdapter";
import { fetchFredIncremental, fredBootstrapObservationStart } from "./adapters/fredAdapter";
import {
  fetchOverviewIncremental,
  overviewTemplateForInstrument,
} from "./adapters/overviewXlsxAdapter";
import { fetchWorldBankIncremental } from "./adapters/worldbankAdapter";
import { fetchFredCompositeIncremental } from "./fredComposite";
import { fredFastChannelFor } from "./fredFastChannel/catalog";
import { extendWithFastChannel } from "./fredFastChannel/fetchFastChannel";
import { fiscalCompositeSpec } from "./fiscalCompositeFred";
import { usovCompositeSpec } from "./usovCompositeFred";
import type { SubscriptionWithRelations } from "./runSubscription";
import type { FetchIncrementalResult } from "./types";
import { parseReleaseRule } from "./releaseRule";
import { fredReleaseIdsForPackage } from "./fredReleaseCalendar/catalog";

function minIntervalMs(source: DataSource): number {
  const rl = source.rateLimit as { minIntervalMs?: number } | null;
  return typeof rl?.minIntervalMs === "number" ? rl.minIntervalMs : 500;
}

/** Real-estate client throttles each actual HTTP request by 5s. Cached package
 * members are not new source requests; delaying 474 of them costs ~40 minutes.
 * Keep stronger source limits and all other providers unchanged. */
export function dispatchDelayMs(source: DataSource, metadata?: unknown): number {
  const interval = minIntervalMs(source);
  return source.id === "nbs-realestate" && readScrapeObject(metadata)?.provider === "nbs_realestate" && interval <= 5_000 ? 0 : interval;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function readScrapeObject(metadata: unknown): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== "object") return null;
  const scrape = (metadata as Record<string, unknown>).scrape;
  return scrape && typeof scrape === "object" ? (scrape as Record<string, unknown>) : null;
}

function readWorldBankOptions(metadata: unknown):
  | { annualObservationDate?: "year_start" | "year_end"; historyStartYear?: number }
  | undefined {
  if (!metadata || typeof metadata !== "object") return undefined;
  const wb = (metadata as Record<string, unknown>).worldbank;
  if (!wb || typeof wb !== "object") return undefined;
  const row = wb as Record<string, unknown>;
  return {
    annualObservationDate:
      row.annualObservationDate === "year_end" ? "year_end" : "year_start",
    historyStartYear:
      typeof row.historyStartYear === "number" && Number.isFinite(row.historyStartYear)
        ? row.historyStartYear
        : undefined,
  };
}

/** 按 DataSource / metadata 分发增量拉取（与 runSubscription 原逻辑一致） */
export async function fetchSubscriptionIncremental(
  sub: SubscriptionWithRelations,
  fetchStart: string,
): Promise<FetchIncrementalResult> {
  if (sub.source.adapterKind === SourceAdapterKind.FRED_API) {
    const apiKey = process.env.FRED_API_KEY?.trim();
    if (!apiKey) throw new Error("未配置 FRED_API_KEY");
    await sleep(minIntervalMs(sub.source));
    const readPublication = Boolean(sub.releasePackageId) &&
      parseReleaseRule(sub.releasePackage?.releaseTemplate ?? sub.releaseRule).type === "economic_calendar";
    const readReleaseIdentity = (fredReleaseIdsForPackage(sub.releasePackageId ?? "")?.length ?? 0) > 1;
    const composite =
      usovCompositeSpec(sub.instrument.code) ?? fiscalCompositeSpec(sub.instrument.code);
    if (composite) {
      return fetchFredCompositeIncremental(composite, apiKey, fetchStart, readPublication, readReleaseIdentity);
    }
    const fred = await fetchFredIncremental(sub.sourceSeriesKey, apiKey, fredBootstrapObservationStart(fetchStart, sub.instrument.metadata), undefined, readPublication, readReleaseIdentity);
    // H.15 / TIPS / VIX 等：原发布机构当天就公布同一组数字，补上 FRED 还没转载的最新几天
    const fastChannel = fredFastChannelFor(sub.sourceSeriesKey);
    return fastChannel
      ? extendWithFastChannel(sub.sourceSeriesKey, fastChannel, fred, fetchStart)
      : fred;
  }

  if (sub.source.adapterKind === SourceAdapterKind.REST_API) {
    await sleep(dispatchDelayMs(sub.source, sub.instrument.metadata));
    if (sub.source.id === "eurostat") {
      const { fetchEurostatIncremental } = await import("./adapters/eurostatAdapter");
      return fetchEurostatIncremental(sub.instrument.code, fetchStart);
    }
    if (sub.source.id === "ecb-data") {
      const { fetchEcbIncremental } = await import("./adapters/ecbAdapter");
      return fetchEcbIncremental(sub.instrument.code, fetchStart);
    }
    if (sub.source.id === "boj-time-series") {
      const { findJpBojCoreSeries } = await import("./bojCore/catalog");
      if (findJpBojCoreSeries(sub.instrument.code)) {
        const { fetchJpBojCoreIncremental } = await import("./adapters/bojCoreAdapter");
        return fetchJpBojCoreIncremental(sub.instrument.code);
      }
      const { fetchBojIncremental } = await import("./adapters/bojAdapter");
      return fetchBojIncremental(sub.instrument.code);
    }
    const scrapeObj = readScrapeObject(sub.instrument.metadata);
    if (scrapeObj) {
      if (scrapeObj.provider === "mof_budget_accounts") {
        const { fetchMofBudgetAccountsIncremental } = await import("./adapters/mofBudgetAccountsAdapter");
        return fetchMofBudgetAccountsIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "market_internals_daily") {
        const { fetchMarketInternalsIncremental } = await import("./adapters/marketInternalsAdapter");
        return fetchMarketInternalsIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "jp_mof_corporate_fiscal") {
        const { fetchJpMofCorporateFiscalIncremental } = await import("./adapters/jpMofCorporateFiscalAdapter");
        return fetchJpMofCorporateFiscalIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "jp_meti_iip") {
        const { fetchJpMetiIipIncremental } = await import("./adapters/jpMetiIipAdapter");
        return fetchJpMetiIipIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "jp_mhlw_monthly_labour") {
        const { fetchJpMhlwMonthlyLabourIncremental } = await import(
          "./adapters/jpMhlwMonthlyLabourAdapter"
        );
        return fetchJpMhlwMonthlyLabourIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "jp_esri_consumer_confidence") {
        const { fetchJpEsriConsumerConfidenceIncremental } = await import(
          "./adapters/jpEsriConsumerConfidenceAdapter"
        );
        return fetchJpEsriConsumerConfidenceIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "jp_cao_economy_watchers") {
        const { fetchJpCaoEconomyWatchersIncremental } = await import(
          "./adapters/jpCaoEconomyWatchersAdapter"
        );
        return fetchJpCaoEconomyWatchersIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "jp_esri_machinery_orders") {
        const { fetchJpEsriMachineryOrdersIncremental } = await import(
          "./adapters/jpEsriMachineryOrdersAdapter"
        );
        return fetchJpEsriMachineryOrdersIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "jp_esri_gdp") {
        const { fetchJpEsriGdpIncremental } = await import("./adapters/jpEsriGdpAdapter");
        return fetchJpEsriGdpIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "japan_mof_jgb") {
        const { fetchJapanMofJgbIncremental } = await import("./adapters/japanMofJgbAdapter");
        return fetchJapanMofJgbIncremental(sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "ism_official") {
        const { fetchIsmOfficialIncremental } = await import(
          "./adapters/ismOfficialAdapter"
        );
        return fetchIsmOfficialIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "tradingeconomics_ism") {
        const { fetchTradingEconomicsIsmIncremental } = await import(
          "./adapters/tradingEconomicsIsmAdapter"
        );
        return fetchTradingEconomicsIsmIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "tradingeconomics_ism_svc") {
        const { fetchTradingEconomicsIsmSvcIncremental } = await import(
          "./adapters/tradingEconomicsIsmSvcAdapter"
        );
        return fetchTradingEconomicsIsmSvcIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "tradingeconomics_caixin_mfg_pmi") {
        const { fetchTradingEconomicsCaixinPmiIncremental } = await import(
          "./adapters/tradingEconomicsCaixinPmiAdapter"
        );
        return fetchTradingEconomicsCaixinPmiIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "tradingeconomics_caixin_svc_pmi") {
        const { fetchTradingEconomicsCaixinServicesPmiIncremental } = await import(
          "./adapters/tradingEconomicsCaixinServicesPmiAdapter"
        );
        return fetchTradingEconomicsCaixinServicesPmiIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "tradingeconomics_caixin_composite_pmi") {
        const { fetchTradingEconomicsCaixinCompositePmiIncremental } = await import(
          "./adapters/tradingEconomicsCaixinCompositePmiAdapter"
        );
        return fetchTradingEconomicsCaixinCompositePmiIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "tradingeconomics_eurozone_composite_pmi") {
        const { fetchTradingEconomicsEuroCompositePmiIncremental } = await import(
          "./adapters/tradingEconomicsEuroCompositePmiAdapter"
        );
        return fetchTradingEconomicsEuroCompositePmiIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "nyfed_recession") {
        const { fetchNyFedRecessionIncremental } = await import(
          "./adapters/nyFedRecessionAdapter"
        );
        return fetchNyFedRecessionIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "zillow_zori") {
        const { fetchZillowZoriIncremental } = await import(
          "./adapters/zillowZoriAdapter"
        );
        return fetchZillowZoriIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "nyfed_hhdc") {
        const { fetchNyFedHhdcIncremental } = await import("./adapters/nyFedHhdcAdapter");
        return fetchNyFedHhdcIncremental(sub.instrument.code);
      }
      if (scrapeObj.provider === "nyfed_gscpi") {
        const { fetchNyFedGscpiIncremental } = await import(
          "./adapters/nyFedGscpiAdapter"
        );
        return fetchNyFedGscpiIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (
        scrapeObj.provider === "finra_margin_debit_balances" ||
        scrapeObj.provider === "finra_margin_free_credit_cash" ||
        scrapeObj.provider === "finra_margin_free_credit_margin"
      ) {
        const { fetchFinraMarginDebtIncremental } = await import(
          "./adapters/finraMarginDebtAdapter"
        );
        return fetchFinraMarginDebtIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (
        typeof scrapeObj.provider === "string" &&
        scrapeObj.provider.startsWith("ritter_ipo_")
      ) {
        const { fetchRitterIpoIncremental } = await import("./adapters/ritterIpoAdapter");
        return fetchRitterIpoIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (
        typeof scrapeObj.provider === "string" &&
        scrapeObj.provider.startsWith("nfra_banking_")
      ) {
        const { fetchNfraBankingIncremental } = await import(
          "./adapters/nfraBankingAdapter"
        );
        return fetchNfraBankingIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "damodaran_erp") {
        const { fetchDamodaranErpIncremental } = await import(
          "./adapters/damodaranErpAdapter"
        );
        return fetchDamodaranErpIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "cboe_vix9d" || scrapeObj.provider === "cboe_vvix") {
        const { fetchCboeIndicesIncremental } = await import(
          "./adapters/cboeIndicesAdapter"
        );
        return fetchCboeIndicesIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      // multpl.com 月度表：Shiller CAPE 与标普500 PE 同一表结构，URL 取自 metadata.scrape.url
      if (scrapeObj.provider === "shiller_cape" || scrapeObj.provider === "multpl_sp500_pe") {
        const { fetchShillerCapeIncremental } = await import(
          "./adapters/shillerCapeAdapter"
        );
        return fetchShillerCapeIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "yahoo_chart") {
        const { fetchYahooChartIncremental } = await import("./adapters/yahooChartAdapter");
        return fetchYahooChartIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "wgc_gold_price") {
        const { fetchWgcGoldPriceIncremental } = await import("./adapters/wgcGoldPriceAdapter");
        return fetchWgcGoldPriceIncremental(sub.instrument.metadata, fetchStart);
      }
      if (scrapeObj.provider === "gold_etf_holdings") {
        const { fetchGoldEtfHoldingsIncremental } = await import(
          "./adapters/goldEtfHoldingsAdapter"
        );
        return fetchGoldEtfHoldingsIncremental(sub.instrument.metadata, fetchStart);
      }
      if (scrapeObj.provider === "nbs_pmi") {
        const { fetchNbsPmiIncremental } = await import("./adapters/nbsPmiAdapter");
        return fetchNbsPmiIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "bls_ppi") {
        const { fetchBlsPpiIncremental } = await import("./adapters/blsPpiAdapter");
        return fetchBlsPpiIncremental(sub.instrument.metadata, fetchStart);
      }
      if (scrapeObj.provider === "nbs_cpi") {
        const { fetchNbsCpiIncremental } = await import("./adapters/nbsCpiAdapter");
        return fetchNbsCpiIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "nbs_retail") {
        const { fetchNbsRetailIncremental } = await import("./adapters/nbsRetailAdapter");
        return fetchNbsRetailIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "nbs_ppi") {
        const { fetchNbsPpiIncremental } = await import("./adapters/nbsPpiAdapter");
        return fetchNbsPpiIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "nbs_industrial") {
        const { fetchNbsIndustrialIncremental } = await import("./adapters/nbsIndustrialAdapter");
        return fetchNbsIndustrialIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "nbs_industrial_enterprise") {
        const { fetchNbsIndustrialEnterpriseIncremental } = await import(
          "./adapters/nbsIndustrialEnterpriseAdapter"
        );
        return fetchNbsIndustrialEnterpriseIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "nbs_gdp") {
        const { fetchNbsGdpIncremental } = await import("./adapters/nbsGdpAdapter");
        return fetchNbsGdpIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "nbs_population") {
        const { fetchNbsPopulationIncremental } = await import("./adapters/nbsPopulationAdapter");
        return fetchNbsPopulationIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "nbs_product_output") {
        const { fetchNbsProductOutputIncremental } = await import("./adapters/nbsProductOutputAdapter");
        return fetchNbsProductOutputIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "nbs_fai") {
        const { fetchNbsFaiIncremental } = await import("./adapters/nbsFaiAdapter");
        return fetchNbsFaiIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "nbs_realestate") {
        const { fetchNbsRealEstateIncremental } = await import("./adapters/nbsRealEstateAdapter");
        return fetchNbsRealEstateIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "mof_fiscal") {
        const { fetchMofFiscalIncremental } = await import("./adapters/mofFiscalAdapter");
        return fetchMofFiscalIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "pbc_monetary") {
        const { fetchPbcMonetaryIncremental } = await import("./adapters/pbcMonetaryAdapter");
        return fetchPbcMonetaryIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "safe_external") {
        const { fetchSafeExternalIncremental } = await import("./adapters/safeExternalAdapter");
        return fetchSafeExternalIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "mofcom_trade") {
        const { fetchMofcomTradeIncremental } = await import("./adapters/mofcomTradeAdapter");
        return fetchMofcomTradeIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
      }
      if (scrapeObj.provider === "gacc_commodity") {
        const { fetchGaccCommodityIncremental } = await import("./adapters/gaccCommodityAdapter");
        return fetchGaccCommodityIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      if (scrapeObj.provider === "tsa_passenger_volumes") {
        const { fetchTsaPassengerVolumesIncremental } = await import(
          "./adapters/tsaPassengerVolumesAdapter"
        );
        return fetchTsaPassengerVolumesIncremental(
          sub.instrument.metadata,
          sub.instrument.code,
          fetchStart,
        );
      }
      // 国交省住宅着工时系列表（e-Stat 文件区）：e-Stat DB 表一年才更新一次，见 housingStartsTimeSeries.ts
      if (scrapeObj.provider === "mlit_housing_starts_ts") {
        const { fetchHousingStartsTimeSeries, isHousingStartsColumn } = await import(
          "./jpHousingPopulation/housingStartsTimeSeries"
        );
        if (!isHousingStartsColumn(scrapeObj.column)) throw new Error(`mlit_housing_starts_ts：未知列 ${String(scrapeObj.column)}`);
        const all = (await fetchHousingStartsTimeSeries())[scrapeObj.column];
        const from = new Date(`${fetchStart}T00:00:00Z`);
        return {
          points: all.filter((p) => p.obsDate >= from),
          sourceLatestObsDate: all.at(-1)?.obsDate ?? null,
          skippedInvalid: 0,
        };
      }
      const { fetchWebScrapeIncremental } = await import("./adapters/webScrapeAdapter");
      return fetchWebScrapeIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    }
    if (sub.sourceId === "estat-jp") {
      const { fetchEStatIncremental } = await import("./adapters/eStatAdapter");
      return fetchEStatIncremental(sub.sourceSeriesKey, fetchStart, sub.instrument.metadata);
    }
    if (sub.sourceId === "treasury-fiscal-data") {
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
      const { fetchTreasuryFiscalIncremental } = await import(
        "./adapters/treasuryFiscalDataAdapter"
      );
      return fetchTreasuryFiscalIncremental(sub.sourceSeriesKey, fetchStart);
    }
    if (sub.sourceId === "cftc-cot") {
      const { fetchCftcCotIncremental } = await import("./adapters/cftcCotAdapter");
      return fetchCftcCotIncremental(sub.instrument.metadata, fetchStart);
    }
    if (sub.sourceId === "imf-il") {
      const { fetchImfIlGoldIncremental } = await import("./adapters/imfIlGoldAdapter");
      // 只存 IMF 原始量的公吨规整值；原 c11「百万常衡盎司」换算已退役（二次指标走指标运算）
      return fetchImfIlGoldIncremental(fetchStart, "metric_tons");
    }
    return fetchBisIncremental(sub.sourceSeriesKey, fetchStart);
  }

  if (sub.source.adapterKind === SourceAdapterKind.WORLD_BANK_API) {
    await sleep(minIntervalMs(sub.source));
    return fetchWorldBankIncremental(
      sub.sourceSeriesKey,
      fetchStart,
      readWorldBankOptions(sub.instrument.metadata),
    );
  }

  if (sub.source.adapterKind === SourceAdapterKind.BULK_FILE) {
    const scrapeObj = readScrapeObject(sub.instrument.metadata);
    if (scrapeObj?.provider === "umich_official_csv") {
      const { fetchUmichCsvIncremental } = await import("./adapters/umichCsvAdapter");
      return fetchUmichCsvIncremental();
    }
    if (scrapeObj?.provider === "bts_transport") {
      const { fetchBtsTransportIncremental } = await import("./adapters/btsTransportAdapter");
      return fetchBtsTransportIncremental(sub.sourceSeriesKey);
    }
    if (scrapeObj?.provider === "eia_wpsr_xls") {
      const { fetchEiaWpsrIncremental } = await import("./adapters/eiaWpsrAdapter");
      return fetchEiaWpsrIncremental(
        sub.instrument.metadata,
        sub.instrument.code,
        fetchStart,
      );
    }
    if (scrapeObj?.provider === "jp_meti_retail") {
      const { fetchJpMetiRetailIncremental } = await import(
        "./adapters/jpMetiRetailAdapter"
      );
      return fetchJpMetiRetailIncremental(
        sub.instrument.metadata,
        sub.instrument.code,
        fetchStart,
      );
    }
    if (scrapeObj?.provider === "jp_mof_reserves") {
      const { fetchJpMofReservesIncremental } = await import(
        "./adapters/jpMofReservesAdapter"
      );
      return fetchJpMofReservesIncremental(
        sub.instrument.metadata,
        sub.instrument.code,
        fetchStart,
      );
    }
    if (scrapeObj?.provider === "jp_jnto_visitor_arrivals") {
      const { fetchJpJntoVisitorArrivalsIncremental } = await import(
        "./adapters/jpJntoVisitorArrivalsAdapter"
      );
      return fetchJpJntoVisitorArrivalsIncremental(
        sub.instrument.metadata,
        sub.instrument.code,
        fetchStart,
      );
    }
    if (scrapeObj?.provider === "jp_customs_trade") {
      const { fetchJpCustomsTradeIncremental } = await import("./adapters/jpCustomsTradeAdapter");
      return fetchJpCustomsTradeIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    }
    if (scrapeObj?.provider === "us_census_trade_detail") {
      const { fetchUsTradeDetailIncremental } = await import("./adapters/usTradeDetailAdapter");
      return fetchUsTradeDetailIncremental(sub.instrument.metadata, sub.instrument.code);
    }
    if (scrapeObj?.provider === "manheim_muvvi_official_xlsx") {
      const { fetchManheimMuvviIncremental } = await import("./adapters/manheimMuvviAdapter");
      return fetchManheimMuvviIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    }
    if (scrapeObj?.provider === "jp_mof_external_position") {
      const { fetchJpMofExternalPositionIncremental } = await import("./adapters/jpMofExternalPositionAdapter");
      return fetchJpMofExternalPositionIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    }
    if (scrapeObj?.provider === "jp_mof_securities_transactions") {
      const { fetchJpMofSecuritiesTransactionsIncremental } = await import("./adapters/jpMofSecuritiesTransactionsAdapter");
      return fetchJpMofSecuritiesTransactionsIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    }
    if (scrapeObj?.provider === "jp_mof_corporate_fiscal") {
      const { fetchJpMofCorporateFiscalIncremental } = await import("./adapters/jpMofCorporateFiscalAdapter");
      return fetchJpMofCorporateFiscalIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    }
    if (scrapeObj?.provider === "jp_cycle_labor") {
      const { fetchJpCycleLaborIncremental } = await import("./adapters/jpCycleLaborAdapter");
      return fetchJpCycleLaborIncremental(sub.instrument.metadata, sub.instrument.code);
    }
    if (scrapeObj?.provider === "jp_tourism_core") {
      const { fetchJpTourismCoreIncremental } = await import("./adapters/jpTourismCoreAdapter");
      return fetchJpTourismCoreIncremental(sub.instrument.metadata, sub.instrument.code, fetchStart);
    }
    if (scrapeObj?.provider === "jp_mlit_property_price") {
      const { fetchJpMlitPropertyPriceWorkbook, parseJpMlitNationalResidentialPriceIndex } = await import("./jpHousingPopulation/propertyPrice");
      const points = parseJpMlitNationalResidentialPriceIndex(await fetchJpMlitPropertyPriceWorkbook());
      return { points: points.filter((point) => point.obsDate >= new Date(`${fetchStart}T00:00:00Z`)), sourceLatestObsDate: points.at(-1)?.obsDate ?? null, skippedInvalid: 0 };
    }
    const template = overviewTemplateForInstrument(sub.instrument.code);
    if (!template) {
      throw new Error(`BULK_FILE 未识别仪器 ${sub.instrument.code}`);
    }
    return fetchOverviewIncremental(template, sub.instrument.code, fetchStart);
  }

  if (sub.source.adapterKind === SourceAdapterKind.MANUAL) {
    throw new Error("MANUAL 订阅需人工更新或通过 sync_one --force 跳过");
  }

  throw new Error(`尚未实现适配器：${sub.source.adapterKind}`);
}
