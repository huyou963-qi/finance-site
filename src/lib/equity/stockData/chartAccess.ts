import type { NextRequest } from "next/server";
import {
  getViewerFromRequest,
  loadFeatureAccessPolicy,
  viewerFromAccessUser,
  type AccessUserLike,
} from "@/lib/access/featureAccess";
import { resolveFeatureAccess, STOCK_DATA_CHARTS_FEATURE_ID } from "@/lib/access/featureCatalog";

export async function canUseStockDataCharts(req: NextRequest, access?: AccessUserLike): Promise<boolean> {
  const [viewer, policy] = await Promise.all([
    access ? Promise.resolve(viewerFromAccessUser(access)) : getViewerFromRequest(req),
    loadFeatureAccessPolicy(),
  ]);
  return resolveFeatureAccess(policy, "equity-stock-data", viewer) === "allowed"
    && resolveFeatureAccess(policy, STOCK_DATA_CHARTS_FEATURE_ID, viewer) === "allowed";
}
