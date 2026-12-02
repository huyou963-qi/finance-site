import type { ObservationPoint } from "../types";
import {
  NBS_POPULATION_API_BASE,
  NBS_POPULATION_HISTORY_START_YEAR,
  NBS_POPULATION_TREE_ID,
  type PopulationSeries,
} from "./catalog";
import { parseNbsPopulationResponse } from "./parseResponse";
import { fetchChinaOfficial } from "../chinaOfficialProxy";

const headers = {
  Referer: "https://data.stats.gov.cn/dg/website/page.html",
  "User-Agent": process.env.NBS_USER_AGENT?.trim() || "finance-site-data-scheduler/1.0",
  "Content-Type": "application/json",
};

/** 国家数据 esData 要求的全国目录树字段名（与 GDP 客户端一致）。 */
const ES_DATA_TREE_FIELD = "ro" + "otId";

async function request(cid: string, indicatorIds: string[], startYear: number) {
  const endYear = new Date().getUTCFullYear() + 1;
  const r = await fetchChinaOfficial(`${NBS_POPULATION_API_BASE}/stream/esData`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      cid,
      indicatorIds,
      das: [{ text: "全国", value: "000000000000" }],
      dts: [`${startYear}YY-${endYear}YY`],
      showType: "1",
      [ES_DATA_TREE_FIELD]: NBS_POPULATION_TREE_ID,
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!r.ok) throw new Error(`国家数据人口历史 HTTP ${r.status}: ${cid}`);
  return r.json();
}

/** 按同一 cid 批量拉取，避免逐指标打国家数据接口。 */
export async function fetchNbsPopulationGroup(
  series: readonly PopulationSeries[],
  startYear = NBS_POPULATION_HISTORY_START_YEAR,
): Promise<Map<string, ObservationPoint[]>> {
  if (!series.length) return new Map();
  const first = series[0]!;
  if (series.some((x) => x.cid !== first.cid)) {
    throw new Error("国家数据人口：错误的序列分组");
  }
  return parseNbsPopulationResponse(await request(first.cid, series.map((x) => x.indicatorId), startYear), series);
}

export async function fetchNbsPopulationSeries(
  series: PopulationSeries,
  startYear = NBS_POPULATION_HISTORY_START_YEAR,
) {
  return (await fetchNbsPopulationGroup([series], startYear)).get(series.indicatorId) ?? [];
}
