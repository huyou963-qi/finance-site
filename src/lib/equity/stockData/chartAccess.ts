import type { NextRequest } from "next/server";
import { getViewerFromRequest, loadFeatureAccessPolicy } from "@/lib/access/featureAccess";
import { resolveFeatureAccess, STOCK_DATA_CHARTS_FEATURE_ID } from "@/lib/access/featureCatalog";

export async function canUseStockDataCharts(req: NextRequest): Promise<boolean> {
  const [viewer, policy] = await Promise.all([getViewerFromRequest(req), loadFeatureAccessPolicy()]);
  return resolveFeatureAccess(policy, "equity-stock-data", viewer) === "allowed"
    && resolveFeatureAccess(policy, STOCK_DATA_CHARTS_FEATURE_ID, viewer) === "allowed";
}
