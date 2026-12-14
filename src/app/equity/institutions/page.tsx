import { Suspense } from "react";
import { FeatureGate } from "@/components/access/FeatureGate";
import { getServerTr } from "@/i18n/serverText";
import { InstitutionsClient } from "./InstitutionsClient";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const tr = await getServerTr();
  return {
    title: tr("13F 机构持仓与明星基金追踪 | GekkoTech"),
    description: tr("追踪 SEC Form 13F 明星基金、全市场机构重仓组合、最新披露动态与季度行业资金共识。"),
  };
}

export default async function InstitutionsPage() {
  const tr = await getServerTr();
  return (
    <FeatureGate featureId="equity-institutions">
      <Suspense fallback={<p className="p-6 text-sm text-fs-muted">{tr("正在加载机构持仓数据…")}</p>}>
        <InstitutionsClient />
      </Suspense>
    </FeatureGate>
  );
}
