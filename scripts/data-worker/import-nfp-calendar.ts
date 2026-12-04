import { readFile } from "node:fs/promises";
import { prisma } from "../../src/lib/prisma";
import { storeNfpReleaseCalendar, syncNfpReleaseCalendar } from "../../src/lib/forecast/usNfp/releases";

async function main() {
  const localBlsHtml = process.argv[2];
  const now = new Date();
  if (localBlsHtml) {
    const count = await storeNfpReleaseCalendar(await readFile(localBlsHtml, "utf8"), now);
    console.log(`Read ${count} dated releases from the saved BLS schedule`);
  } else {
    await syncNfpReleaseCalendar(now);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
