import { FeatureGate } from "@/components/access/FeatureGate";
import { InvestmentCaseClient } from "./InvestmentCaseClient";

export default async function InvestmentCasePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <FeatureGate featureId="investments">
      <InvestmentCaseClient caseId={(await params).id} />
    </FeatureGate>
  );
}
