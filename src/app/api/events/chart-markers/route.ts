import { NextRequest, NextResponse } from "next/server";
import type { EventImportance } from "@prisma/client";
import { loadChartEventMarkers } from "@/lib/data/chartEventMarkers";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

function parseCsv(param: string | null): string[] {
  if (!param?.trim()) return [];
  return param
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const symbol = sp.get("symbol")?.trim();
    if (!symbol) {
      return NextResponse.json({ error: "缺少 symbol" }, { status: 400 });
    }
    const minImportance = sp.get("minImportance") as EventImportance | null;
    const includeSec = sp.get("includeSec");
    const includeMarket = sp.get("includeMarket");
    const result = await loadChartEventMarkers({
      symbol,
      largeSurpriseOnly: sp.get("largeSurpriseOnly") === "1",
      from: sp.get("from") ?? undefined,
      to: sp.get("to") ?? undefined,
      expand: sp.get("expand") ?? undefined,
      scopeMode: sp.get("scopeMode") ?? sp.get("mode") ?? undefined,
      assets: parseCsv(sp.get("assets")),
      industries: parseCsv(sp.get("industries")),
      countries: parseCsv(sp.get("countries")),
      types: parseCsv(sp.get("types")),
      minImportance: minImportance || undefined,
      includeSec: includeSec === null ? undefined : includeSec !== "0",
      includeMarket: includeMarket === null ? undefined : includeMarket !== "0",
      limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    logApiError("events:chart-markers", req, "GET failed", e);
    return NextResponse.json({ error: safeClientErrorMessage(e, "加载图表事件标记失败") }, { status: 500 });
  }
}
