import type { ObservationPoint } from "../types";
import {
  NBS_GDP_ROOT_ID, // pragma: allowlist secret
  nbsFetchEsData,
  parseNbsAnnualEsData,
  parseNbsMonthlyEsData,
} from "../nbsDataApi";
import { NBS_PRODUCT_OUTPUT_SERIES, type ProductOutputSeries } from "./catalog";

async function request(seriesGroup: readonly ProductOutputSeries[], startYear: number) {
  const first = seriesGroup[0]!;
  if (
    seriesGroup.some(
      (x) => x.cid !== first.cid || x.frequency !== first.frequency,
    )
  ) {
    throw new Error("国家数据产品产量：错误的序列分组");
  }
  return nbsFetchEsData({
    cid: first.cid,
    indicatorIds: seriesGroup.map((x) => x.indicatorId),
    startYear,
    period: first.frequency,
    // 年度农业与人口/GDP 共用全国年度树根。
    rootId: first.frequency === "annual" ? NBS_GDP_ROOT_ID : undefined, // pragma: allowlist secret
    context: `国家数据产品产量历史 ${first.cid}`,
  });
}

function parseGroup(
  payload: unknown,
  seriesGroup: readonly ProductOutputSeries[],
): Map<string, ObservationPoint[]> {
  const first = seriesGroup[0]!;
  const ids = seriesGroup.map((x) => x.indicatorId);
  const boundsById = Object.fromEntries(
    seriesGroup.map((item) => [item.indicatorId, { min: item.minValue, max: item.maxValue }]),
  );
  const byId =
    first.frequency === "annual"
      ? parseNbsAnnualEsData(payload, ids, {
          boundsById,
          context: "国家数据农产品产量",
        })
      : parseNbsMonthlyEsData(payload, ids, {
          boundsById,
          context: "国家数据工业/能源产品产量",
        });
  const out = new Map<string, ObservationPoint[]>();
  for (const item of seriesGroup) {
    out.set(item.code, byId.get(item.indicatorId) ?? []);
  }
  return out;
}

export async function fetchNbsProductOutputGroup(
  seriesGroup: readonly ProductOutputSeries[],
  startYear: number,
): Promise<Map<string, ObservationPoint[]>> {
  if (!seriesGroup.length) return new Map();
  return parseGroup(await request(seriesGroup, startYear), seriesGroup);
}

export async function fetchNbsProductOutputSeries(
  series: ProductOutputSeries,
  startYear: number,
): Promise<ObservationPoint[]> {
  return (
    (await fetchNbsProductOutputGroup([series], startYear)).get(series.code) ?? []
  );
}

/** 按 cid+频率分组回填；多数产品各占独立 cid，请求次数≈产品数。 */
export async function fetchNbsProductOutputHistory(): Promise<
  Map<string, ObservationPoint[]>
> {
  const groups = new Map<string, ProductOutputSeries[]>();
  for (const item of NBS_PRODUCT_OUTPUT_SERIES) {
    const key = `${item.frequency}:${item.cid}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const out = new Map<string, ObservationPoint[]>();
  for (const [, items] of groups) {
    const startYear = Math.min(...items.map((x) => x.startYear));
    const points = await fetchNbsProductOutputGroup(items, startYear);
    for (const [code, seriesPoints] of points) out.set(code, seriesPoints);
  }
  return out;
}
