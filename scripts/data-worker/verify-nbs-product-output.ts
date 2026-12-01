import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { readFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import {
  NBS_PRODUCT_OUTPUT_CODES,
  NBS_PRODUCT_OUTPUT_SERIES,
  NBS_PRODUCT_OUTPUT_SERIES_COUNT,
  NBS_PRODUCT_OUTPUT_SOURCE,
} from "../../src/lib/data/scheduler/nbsProductOutput/catalog";

loadEnvConfig(process.cwd());

async function main() {
  if (
    new Set(NBS_PRODUCT_OUTPUT_CODES).size !== NBS_PRODUCT_OUTPUT_CODES.length ||
    NBS_PRODUCT_OUTPUT_CODES.length !== NBS_PRODUCT_OUTPUT_SERIES_COUNT ||
    NBS_PRODUCT_OUTPUT_SERIES_COUNT !== 142
  ) {
    throw new Error(`产品产量 catalog 数量异常：${NBS_PRODUCT_OUTPUT_CODES.length}`);
  }
  if (!process.argv.includes("--db")) {
    console.log(
      `[verify-nbs-product-output] catalog 通过：${NBS_PRODUCT_OUTPUT_SERIES_COUNT} 条官方可得序列`,
    );
    return;
  }
  const p = new PrismaClient();
  let errors = 0;
  try {
    for (const item of NBS_PRODUCT_OUTPUT_SERIES) {
      const x = await p.instrument.findUnique({
        where: { code: item.code },
        include: { dataSubscription: true },
      });
      const count = x
        ? await p.macroObservation.count({ where: { instrumentId: x.id } })
        : 0;
      const md = x?.metadata as Record<string, unknown> | undefined;
      const scrape = md?.scrape as Record<string, unknown> | undefined;
      const ok =
        x &&
        count > 0 &&
        x.dataSubscription?.enabled &&
        x.dataSubscription.sourceId === NBS_PRODUCT_OUTPUT_SOURCE.id &&
        (item.frequency === "annual"
          ? x.dataSubscription.revisionLookback === 1200
          : (x.dataSubscription.revisionLookback ?? 0) >= 36) &&
        readFetchAcquisition(md)?.status === "known" &&
        scrape?.provider === "nbs_product_output" &&
        scrape?.indicatorId === item.indicatorId;
      if (!ok) {
        console.error(`异常 ${item.code}: observations=${count}`);
        errors++;
      }
    }
  } finally {
    await p.$disconnect();
  }
  if (errors) throw new Error(`[verify-nbs-product-output] 失败：${errors}`);
  console.log("[verify-nbs-product-output] 通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
