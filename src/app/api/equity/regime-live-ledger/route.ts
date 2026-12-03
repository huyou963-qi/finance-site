import { NextRequest, NextResponse } from "next/server";
import { getSectorRegimeLiveLedger } from "@/lib/equity/sectorRegimeLiveLedger";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

export async function GET(req: NextRequest) {
  try {
    return NextResponse.json(await getSectorRegimeLiveLedger(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    logApiError("equity:regime-live-ledger", req, "load failed", error);
    return NextResponse.json(
      { error: safeClientErrorMessage(error, "真实前瞻账本加载失败") },
      { status: 500 },
    );
  }
}
