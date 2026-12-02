import {
  CHINA_PRIVATE_PMI_SERIES_MATCH,
  parseTradingEconomicsChinaPrivatePmiPage,
  type TeChinaPrivatePmiParsedPage,
} from "./parseChinaPrivatePmiPage";

export type TeCaixinServicesPmiParsedPage = TeChinaPrivatePmiParsedPage;

export function parseTradingEconomicsCaixinServicesPmiPage(
  html: string,
): TeCaixinServicesPmiParsedPage {
  return parseTradingEconomicsChinaPrivatePmiPage(html, {
    seriesMatch: CHINA_PRIVATE_PMI_SERIES_MATCH.services,
    contextLabel: "中国服务业 PMI",
  });
}
