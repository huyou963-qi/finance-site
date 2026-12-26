import { NextRequest, NextResponse } from "next/server";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";
import { aggregateAllSectorFundamentals } from "@/lib/equity/fundamentalsAgg";

export async function GET(req: NextRequest) {
  try {
    const sectors = await aggregateAllSectorFundamentals();
    return NextResponse.json(
      { sectors },
      { headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=600" } },
    );
  } catch (e) {
    logApiError("equity:fundamentals-overview", req, "GET failed", e);
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "行业基本面概览加载失败") },
      { status: 500 },
    );
  }
}
