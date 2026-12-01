/**
 * TradingEconomics 中国综合 PMI（民间口径）指标页
 *
 * 与制造业/服务业同属 S&P Global 编制；TE 页现冠名 RatingDog China General Composite PMI。
 */
export const TE_CAIXIN_COMPOSITE_PMI_PAGE_URL =
  "https://tradingeconomics.com/china/composite-pmi";

export const CAIXIN_COMPOSITE_PMI_TE_SYNC_SCRIPT =
  "scripts/data-worker/sync-caixin-composite-pmi-te.ts";

export const CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE = "caixin_cn_composite_pmi";

export const CAIXIN_COMPOSITE_PMI_SCRAPE_PROVIDER =
  "tradingeconomics_caixin_composite_pmi";

export const CAIXIN_COMPOSITE_PMI_TE_LABEL = "China General Composite PMI";

export function isCaixinCompositePmiInstrumentCode(code: string): boolean {
  return code === CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE;
}
