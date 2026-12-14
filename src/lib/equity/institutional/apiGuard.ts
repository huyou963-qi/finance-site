import { NextRequest, NextResponse } from "next/server";
import {
  getViewerFromRequest,
  loadFeatureAccessPolicy,
} from "@/lib/access/featureAccess";
import { resolveFeatureAccess } from "@/lib/access/featureCatalog";
import { logApiError } from "@/lib/observability/logger";

export const INSTITUTIONS_FEATURE_ID = "equity-institutions";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseIsoDateParam(raw: string | null): string | undefined | null {
  if (!raw || !raw.trim()) return undefined;
  const v = raw.trim();
  if (!ISO_DAY.test(v)) return null;
  const d = new Date(`${v}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
  return v;
}

export function parseIntParam(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw || !raw.trim()) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/** 13F 接口统一功能权限门禁（fail-closed：策略读取失败返回 503，未开放或无权返回 403）。 */
export async function guardInstitutionsApi(
  req: NextRequest,
  logTag: string,
): Promise<NextResponse | null> {
  try {
    const [policy, viewer] = await Promise.all([
      loadFeatureAccessPolicy(),
      getViewerFromRequest(req),
    ]);
    const state = resolveFeatureAccess(policy, INSTITUTIONS_FEATURE_ID, viewer);
    if (state !== "allowed") {
      return NextResponse.json(
        { error: "机构持仓功能暂未开放或需要相应权限", code: state },
        { status: 403 },
      );
    }
    return null;
  } catch (e) {
    logApiError(logTag, req, "feature access check failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ error: "权限服务暂时不可用" }, { status: 503 });
  }
}
