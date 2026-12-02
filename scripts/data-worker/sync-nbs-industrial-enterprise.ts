/** 国家统计局工业企业财务与产能利用率全历史回填。 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { fetchNbsIndustrialEnterpriseHistory } from "../../src/lib/data/scheduler/nbsIndustrialEnterprise/client";
import { NBS_IE_CODES } from "../../src/lib/data/scheduler/nbsIndustrialEnterprise/catalog";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

async function main() {
  const history = await fetchNbsIndustrialEnterpriseHistory();
  let upserted = 0;
  for (const code of NBS_IE_CODES) {
    const instrument = await prisma.instrument.findUnique({
      where: { code },
      select: { id: true },
    });
    if (!instrument) throw new Error(`未找到 ${code}，请先 seed`);
    const points = history.get(code) ?? [];
    const result = await upsertMacroObservations(prisma, instrument.id, points);
    upserted += result.upserted;
    console.log(`  ${code} points=${points.length} upserted=${result.upserted}`);
  }
  console.log(`[data:sync-nbs-industrial-enterprise] 完成：upserted=${upserted}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
