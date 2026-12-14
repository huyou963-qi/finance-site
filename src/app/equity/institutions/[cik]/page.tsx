import { Suspense } from "react";
import { notFound } from "next/navigation";
import { FeatureGate } from "@/components/access/FeatureGate";
import { getServerTr } from "@/i18n/serverText";
import { normalizeCik } from "@/lib/quant/thirteenF";
import { InstitutionDetailClient } from "./InstitutionDetailClient";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ cik: string }> };

export async function generateMetadata({ params }: Props) {
  const tr = await getServerTr();
  const { cik } = await params;
  const clean = normalizeCik(cik);
  return {
    title: clean
      ? tr("机构 13F 持仓详情（CIK {cik}） | GekkoTech", { cik: clean })
      : tr("机构持仓不存在 | GekkoTech"),
  };
}

export default async function InstitutionDetailPage({ params }: Props) {
  const tr = await getServerTr();
  const { cik } = await params;
  const clean = normalizeCik(cik);
  if (!clean || !/^\d{10}$/.test(clean)) notFound();

  return (
    <FeatureGate featureId="equity-institutions">
      <Suspense fallback={<p className="p-6 text-sm text-fs-muted">{tr("正在加载机构持仓组合…")}</p>}>
        <InstitutionDetailClient cik={clean} />
      </Suspense>
    </FeatureGate>
  );
}
