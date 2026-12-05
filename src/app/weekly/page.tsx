import type { Metadata } from "next";
import { Suspense } from "react";
import { FeatureLocked } from "@/components/access/FeatureLocked";
import { FeatureAccessUnavailable } from "@/components/access/FeatureAccessUnavailable";
import { checkFeatureAccess } from "@/lib/access/featureAccess";
import { checkFeatureGateAvailability } from "@/lib/access/featureGateAvailability";
import { WeeklyPreview } from "./WeeklyPreview";
import { WeeklyClient } from "./WeeklyClient";
import { getServerTr } from "@/i18n/serverText";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const tr = await getServerTr();
  return {
  title: tr("AI周度观察 — Finance site"),
  description: tr("AI 生成的周度跨资产市场观察报告"),
};
}

export default async function WeeklyPage({ searchParams }: { searchParams: Promise<{ report?: string | string[] }> }) {
  const gate = await checkFeatureGateAvailability("weekly", checkFeatureAccess);
  if (!gate) return <FeatureAccessUnavailable />;
  if (gate.released && !gate.viewer.hasProAccess && gate.viewer.role !== "admin") {
    const { report } = await searchParams;
    return <WeeklyPreview reportId={typeof report === "string" ? report : undefined} guest={gate.viewer.role === null} />;
  }
  if (gate.state !== "allowed") return <FeatureLocked featureId="weekly" state={gate.state} viewer={gate.viewer} />;
  const tr = await getServerTr();
  return (
      <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
        <Suspense fallback={<p className="px-4 py-12 text-sm text-fs-muted">{tr("加载中…")}</p>}>
          <WeeklyClient />
        </Suspense>
      </div>
  );
}
