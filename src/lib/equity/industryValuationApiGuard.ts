import { NextRequest, NextResponse } from "next/server";
import {
  getViewerFromRequest,
  loadFeatureAccessPolicy,
} from "@/lib/access/featureAccess";
import {
  INDUSTRY_VALUATION_FEATURE_ID,
  resolveFeatureAccess,
} from "@/lib/access/featureCatalog";
import { logApiError } from "@/lib/observability/logger";

/** 子行业估值与模板联动接口统一权限门禁（fail-closed：策略读取失败返回 503，未开放或无权返回 403）。 */
export async function guardIndustryValuationApi(
  req: NextRequest,
  logTag: string,
): Promise<NextResponse | null> {
  try {
    const [policy, viewer] = await Promise.all([
      loadFeatureAccessPolicy(),
      getViewerFromRequest(req),
    ]);
    const state = resolveFeatureAccess(policy, INDUSTRY_VALUATION_FEATURE_ID, viewer);
    if (state !== "allowed") {
      return NextResponse.json(
        { error: "子行业估值功能暂未开放或需要相应权限", code: state },
        { status: 403 },
      );
    }
    return null;
  } catch (e) {
    logApiError(logTag, req, "feature access check failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ error: "权限服务暂时不可用" }, { status: 503 });
  }
}
