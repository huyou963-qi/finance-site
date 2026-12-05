import { checkFeatureAccess, loadFeatureAccessPolicy } from "@/lib/access/featureAccess";
import { featureRuleFor } from "@/lib/access/featureCatalog";
import { checkFeatureGateAvailability } from "@/lib/access/featureGateAvailability";

export async function checkResearchAccess(featureId: "weekly" | "articles") {
  const gate = await checkFeatureGateAvailability(featureId, checkFeatureAccess);
  if (!gate) return null;
  const policy = await loadFeatureAccessPolicy();
  return { ...gate, released: featureRuleFor(policy, featureId)?.status === "released" };
}
