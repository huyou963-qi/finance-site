import { NextRequest, NextResponse } from "next/server";
import { guardIndustryValuationApi } from "@/lib/equity/industryValuationApiGuard";
import {
  loadIndustryCompanySnapshots,
  loadIndustryValuationOverview,
} from "@/lib/equity/industryValuationStore";
import { logApiError } from "@/lib/observability/logger";

const headers = { "Cache-Control": "private, max-age=120" };

/**
 * GET /api/equity/industry-valuation
 *   - 无参数：返回 GICS 11 → 74 → 163 完整估值地图与标普 500 分类公司清单
 *   - ?industryCode=453010：返回该三级行业下全部公司的实时专属估值快照（复用 queryStockData 只读库口径）
 */
export async function GET(req: NextRequest) {
  const denied = await guardIndustryValuationApi(req, "equity:industry-valuation");
  if (denied) return denied;

  try {
    const industryCode = req.nextUrl.searchParams.get("industryCode")?.trim();
    if (industryCode) {
      if (!/^\d{6}$/.test(industryCode)) {
        return NextResponse.json({ error: "无效的三级行业代码" }, { status: 400 });
      }
      const snapshots = await loadIndustryCompanySnapshots(industryCode);
      if (!snapshots) {
        return NextResponse.json({ error: "未找到对应的 GICS 三级行业" }, { status: 404 });
      }
      return NextResponse.json(snapshots, { headers });
    }

    const overview = await loadIndustryValuationOverview();
    return NextResponse.json(overview, { headers });
  } catch (e) {
    logApiError("equity:industry-valuation", req, "industry valuation query failed", e);
    return NextResponse.json({ error: "无法读取子行业估值数据，请稍后重试" }, { status: 500 });
  }
}
