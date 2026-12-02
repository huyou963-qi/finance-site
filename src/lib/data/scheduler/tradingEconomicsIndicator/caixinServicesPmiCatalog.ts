/**
 * TradingEconomics 中国服务业 PMI（民间口径）指标页
 *
 * 与制造业同属 S&P Global 编制；TE 页现冠名 RatingDog China General Services PMI。
 * 与官方 NBS 非制造业 PMI 是不同调查，互不冲突。
 */
export const TE_CAIXIN_SERVICES_PMI_PAGE_URL =
  "https://tradingeconomics.com/china/services-pmi";

export const CAIXIN_SERVICES_PMI_TE_SYNC_SCRIPT =
  "scripts/data-worker/sync-caixin-services-pmi-te.ts";

export const CAIXIN_SERVICES_PMI_INSTRUMENT_CODE = "caixin_cn_svc_pmi";

export const CAIXIN_SERVICES_PMI_SCRAPE_PROVIDER =
  "tradingeconomics_caixin_svc_pmi";

export const CAIXIN_SERVICES_PMI_TE_LABEL = "China General Services PMI";

export function isCaixinServicesPmiInstrumentCode(code: string): boolean {
  return code === CAIXIN_SERVICES_PMI_INSTRUMENT_CODE;
}
