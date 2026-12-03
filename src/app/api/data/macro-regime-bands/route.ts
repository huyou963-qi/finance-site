import { NextRequest, NextResponse } from "next/server";
import { listMacroRegimeBands } from "@/lib/data/macroRegimeProjection";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

export async function GET(req: NextRequest) {
  try {
    return NextResponse.json({ bands: await listMacroRegimeBands() });
  } catch (error) {
    logApiError("data:macro-regime-bands", req, "GET failed", error);
    return NextResponse.json(
      { error: safeClientErrorMessage(error, "无法读取 Regime 色带") },
      { status: 502 },
    );
  }
}
