import {
  CHINA_PRIVATE_PMI_SERIES_MATCH,
  parseTradingEconomicsChinaPrivatePmiPage,
  type TeChinaPrivatePmiParsedPage,
} from "./parseChinaPrivatePmiPage";

export type TeCaixinCompositePmiParsedPage = TeChinaPrivatePmiParsedPage;

export function parseTradingEconomicsCaixinCompositePmiPage(
  html: string,
): TeCaixinCompositePmiParsedPage {
  return parseTradingEconomicsChinaPrivatePmiPage(html, {
    seriesMatch: CHINA_PRIVATE_PMI_SERIES_MATCH.composite,
    contextLabel: "中国综合 PMI",
  });
}
