import { InstrumentKind } from "@prisma/client";
import { HomeLanding } from "@/components/home/HomeLanding";
import { prisma } from "@/lib/prisma";
import { loadActiveSiteAnnouncement } from "@/lib/siteAnnouncement";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [announcement, macroSeriesTotal] = await Promise.all([
    loadActiveSiteAnnouncement(),
    prisma.instrument
      .count({ where: { kind: InstrumentKind.MACRO_SERIES } })
      .catch(() => null),
  ]);
  return (
    <div className="-mb-3 -mt-1 flex min-h-full w-full flex-1 flex-col bg-white px-4 pb-4 pt-1 sm:px-6 lg:px-6">
      <HomeLanding
        announcement={announcement}
        initialMacroSeriesCount={macroSeriesTotal}
      />
    </div>
  );
}
