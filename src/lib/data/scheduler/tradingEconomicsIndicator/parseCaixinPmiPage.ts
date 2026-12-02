/**
 * 解析 TE `china/manufacturing-pmi` 页（中国民间制造业 PMI，Caixin/RatingDog 冠名）。
 * 实现复用 `parseChinaPrivatePmiPage`；本文件保留既有导出名以兼容既有测试与 adapter。
 */
import {
  CHINA_PRIVATE_PMI_SERIES_MATCH,
  parseTradingEconomicsChinaPrivatePmiPage,
  type TeChinaPrivatePmiParsedPage,
  type TeChinaPrivatePmiPoint,
} from "./parseChinaPrivatePmiPage";

export type TeCaixinPmiPoint = TeChinaPrivatePmiPoint;
export type TeCaixinPmiParsedPage = TeChinaPrivatePmiParsedPage;

/** 解析 TE 中国制造业 PMI（民间口径）页；找不到锚点句式时 throw。 */
export function parseTradingEconomicsCaixinPmiPage(
  html: string,
): TeCaixinPmiParsedPage {
  return parseTradingEconomicsChinaPrivatePmiPage(html, {
    seriesMatch: CHINA_PRIVATE_PMI_SERIES_MATCH.manufacturing,
    contextLabel: "中国制造业 PMI",
  });
}
