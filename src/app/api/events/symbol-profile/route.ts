import { NextRequest, NextResponse } from "next/server";
import { resolveChartSymbolProfile } from "@/lib/data/assetEventResolver";
import { deriveEventFilterDraft } from "@/lib/data/chartSymbolProfile";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

/** GET /api/events/symbol-profile?symbol=AAPL — 标的画像 + 默认筛选草稿 */
export async function GET(req: NextRequest) {
  try {
    const symbol = req.nextUrl.searchParams.get("symbol")?.trim();
    if (!symbol) {
      return NextResponse.json({ error: "缺少 symbol" }, { status: 400 });
    }
    const profile = await resolveChartSymbolProfile(symbol);
    const draft = deriveEventFilterDraft(profile);
    return NextResponse.json({ profile, draft });
  } catch (e) {
    logApiError("events:symbol-profile", req, "GET failed", e);
    return NextResponse.json({ error: safeClientErrorMessage(e, "加载标的画像失败") }, { status: 500 });
  }
}
