import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { buildCotReportFromDb } from "@/lib/data/cot/buildCotReport";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const report = await buildCotReportFromDb(prisma);
    return NextResponse.json(report);
  } catch (e) {
    logApiError("tools:cot-report", req, "GET failed", e);
    return NextResponse.json({ error: safeClientErrorMessage(e, "加载 COT 报告失败") }, { status: 500 });
  }
}
