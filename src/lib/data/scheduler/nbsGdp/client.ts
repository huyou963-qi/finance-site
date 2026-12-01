import type { ObservationPoint } from "../types";
import { nbsFetchEsData } from "../nbsDataApi";
import { NBS_GDP_ROOT_ID, type GdpFrequency, type GdpSeries } from "./catalog"; // pragma: allowlist secret
import { parseNbsGdpResponse } from "./parseResponse";

async function request(cid: string, indicatorIds: string[], frequency: GdpFrequency, startYear: number) {
  return nbsFetchEsData({
    cid,
    indicatorIds,
    startYear,
    period: frequency === "quarterly" ? "quarterly" : "annual",
    rootId: NBS_GDP_ROOT_ID, // pragma: allowlist secret
    context: `国家数据 GDP 历史 ${cid}`,
  });
}

export async function fetchNbsGdpGroup(
  series: readonly GdpSeries[],
  startYear: number,
): Promise<Map<string, ObservationPoint[]>> {
  if (!series.length) return new Map();
  const first = series[0]!;
  if (series.some((x) => x.cid !== first.cid || x.frequency !== first.frequency)) {
    throw new Error("国家数据 GDP：错误的序列分组");
  }
  const ids = series.map((x) => x.indicatorId);
  const transforms = new Map(series.map((x) => [x.indicatorId, x.transform] as const));
  return parseNbsGdpResponse(
    (await request(first.cid, ids, first.frequency, startYear)) as {
      data?: Array<{ code?: unknown; values?: Array<{ _id?: unknown; value?: unknown }> }>;
    },
    ids,
    first.frequency,
    transforms,
  );
}

export async function fetchNbsGdpSeries(series: GdpSeries, startYear: number) {
  return (await fetchNbsGdpGroup([series], startYear)).get(series.indicatorId) ?? [];
}
