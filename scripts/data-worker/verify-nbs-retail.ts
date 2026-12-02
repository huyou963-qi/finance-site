/**
 * 国家统计局社会消费品零售自检。
 * npm run data:verify-nbs-retail
 * npm run data:verify-nbs-retail -- --db
 */
import { PrismaClient } from "@prisma/client";
import { readFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import {
  NBS_RETAIL_CODES,
  NBS_RETAIL_GOODS_CODES,
  NBS_RETAIL_GOODS_LEAVES,
  retailGoodsCode,
} from "../../src/lib/data/scheduler/nbsRetail/catalog";

const HEADLINE_YOY = "nbs_cn_retail_h_yoy";
const TEMPLATE_GOODS_YOY = NBS_RETAIL_GOODS_LEAVES.map((leaf) =>
  retailGoodsCode(leaf, "yoy"),
);

async function main() {
  console.log(
    `[verify-nbs-retail] catalog 汇总 ${NBS_RETAIL_CODES.length} + 品类 ${NBS_RETAIL_GOODS_CODES.length}`,
  );
  if (!process.argv.includes("--db")) {
    console.log("[verify-nbs-retail] 通过（加 --db 检查数据库与近期观测）");
    return;
  }

  const prisma = new PrismaClient();
  let errors = 0;
  try {
    const headline = await prisma.instrument.findUnique({
      where: { code: HEADLINE_YOY },
      include: { dataSubscription: true },
    });
    const headlineCount = headline
      ? await prisma.macroObservation.count({ where: { instrumentId: headline.id } })
      : 0;
    const metadata = headline?.metadata as Record<string, unknown> | undefined;
    const scrape = metadata?.scrape as Record<string, unknown> | undefined;
    if (
      !headline ||
      headlineCount < 240 ||
      headline.freqLabel !== "月" ||
      headline.unit !== "%" ||
      scrape?.provider !== "nbs_retail" ||
      readFetchAcquisition(metadata)?.status !== "known" ||
      headline.dataSubscription?.sourceId !== "nbs-retail" ||
      !headline.dataSubscription.enabled ||
      headline.dataSubscription.releasePackageId !== "cn.nbs.retail-sales"
    ) {
      console.error(
        `[verify-nbs-retail] headline 异常：observations=${headlineCount} package=${headline?.dataSubscription?.releasePackageId ?? "none"}`,
      );
      errors++;
    } else {
      console.log(`[verify-nbs-retail] ✓ ${HEADLINE_YOY} observations=${headlineCount}`);
    }

    for (const code of TEMPLATE_GOODS_YOY) {
      const item = await prisma.instrument.findUnique({
        where: { code },
        include: { dataSubscription: true },
      });
      const count = item
        ? await prisma.macroObservation.count({ where: { instrumentId: item.id } })
        : 0;
      const meta = item?.metadata as Record<string, unknown> | undefined;
      const goodsScrape = meta?.scrape as Record<string, unknown> | undefined;
      if (
        !item ||
        count < 200 ||
        item.unit !== "%" ||
        goodsScrape?.provider !== "nbs_retail" ||
        typeof goodsScrape?.cid !== "string" ||
        typeof goodsScrape?.indicatorId !== "string" ||
        readFetchAcquisition(meta)?.status !== "known" ||
        item.dataSubscription?.sourceId !== "nbs-retail" ||
        !item.dataSubscription.enabled ||
        item.dataSubscription.releasePackageId !== "cn.nbs.retail-sales"
      ) {
        console.error(
          `[verify-nbs-retail] 品类异常 ${code} observations=${count} package=${item?.dataSubscription?.releasePackageId ?? "none"}`,
        );
        errors++;
      } else {
        console.log(`[verify-nbs-retail] ✓ ${code} observations=${count}`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  if (errors > 0) {
    console.error(`[verify-nbs-retail] 失败：${errors} 项`);
    process.exit(1);
  }
  console.log("[verify-nbs-retail] 通过");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
