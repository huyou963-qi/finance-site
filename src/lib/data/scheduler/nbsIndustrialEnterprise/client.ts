import type { ObservationPoint } from "../types";
import {
  NBS_QUARTERLY_ROOT_ID, // pragma: allowlist secret
  nbsFetchEsData,
  parseNbsMonthlyEsData,
  parseNbsQuarterlyEsData,
} from "../nbsDataApi";
import { NBS_IE_SERIES, type IeSeries } from "./catalog";

async function request(seriesGroup: readonly IeSeries[], startYear: number): Promise<unknown> {
  const first = seriesGroup[0]!;
  if (
    seriesGroup.some(
      (x) => x.cid !== first.cid || x.frequency !== first.frequency,
    )
  ) {
    throw new Error("国家数据工业企业：错误的序列分组");
  }
  return nbsFetchEsData({
    cid: first.cid,
    indicatorIds: seriesGroup.map((x) => x.indicatorId),
    startYear,
    period: first.frequency,
    rootId: first.frequency === "quarterly" ? NBS_QUARTERLY_ROOT_ID : undefined, // pragma: allowlist secret
    context: `国家数据工业企业历史 ${first.cid}`,
  });
}

function parseGroup(
  payload: unknown,
  seriesGroup: readonly IeSeries[],
): Map<string, ObservationPoint[]> {
  const first = seriesGroup[0]!;
  const ids = seriesGroup.map((x) => x.indicatorId);
  // 财务组同 cid 混有 % 与亿元：必须按指标各自上下界校验，不能取并集。
  const boundsById = Object.fromEntries(
    seriesGroup.map((item) => [item.indicatorId, { min: item.min, max: item.max }]),
  );
  const byId =
    first.frequency === "quarterly"
      ? parseNbsQuarterlyEsData(payload, ids, {
          boundsById,
          context: "国家数据工业产能利用率",
        })
      : parseNbsMonthlyEsData(payload, ids, {
          boundsById,
          context: "国家数据工业企业财务",
        });
  const out = new Map<string, ObservationPoint[]>();
  for (const item of seriesGroup) {
    out.set(item.code, byId.get(item.indicatorId) ?? []);
  }
  return out;
}

export async function fetchNbsIndustrialEnterpriseGroup(
  seriesGroup: readonly IeSeries[],
  startYear: number,
): Promise<Map<string, ObservationPoint[]>> {
  if (!seriesGroup.length) return new Map();
  return parseGroup(await request(seriesGroup, startYear), seriesGroup);
}

export async function fetchNbsIndustrialEnterpriseSeries(
  series: IeSeries,
  startYear: number,
): Promise<ObservationPoint[]> {
  return (
    (await fetchNbsIndustrialEnterpriseGroup([series], startYear)).get(series.code) ?? []
  );
}

/** 按 cid+频率分组回填，避免逐指标请求。 */
export async function fetchNbsIndustrialEnterpriseHistory(): Promise<
  Map<string, ObservationPoint[]>
> {
  const groups = new Map<string, IeSeries[]>();
  for (const item of NBS_IE_SERIES) {
    const key = `${item.frequency}:${item.cid}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const out = new Map<string, ObservationPoint[]>();
  for (const [, items] of groups) {
    const startYear = Math.min(...items.map((x) => x.startYear));
    const points = await fetchNbsIndustrialEnterpriseGroup(items, startYear);
    for (const [code, seriesPoints] of points) out.set(code, seriesPoints);
  }
  return out;
}
