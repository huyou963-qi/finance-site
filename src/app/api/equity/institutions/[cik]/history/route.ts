import { NextRequest, NextResponse } from "next/server";
import { logApiError } from "@/lib/observability/logger";
import { normalizeCik, normalizePutCall } from "@/lib/quant/thirteenF";
import { getManagerHoldingHistory } from "@/lib/equity/institutional/query";
import { guardInstitutionsApi } from "@/lib/equity/institutional/apiGuard";

type Ctx = { params: Promise<{ cik: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const denied = await guardInstitutionsApi(req, "equity:institutions:history");
  if (denied) return denied;

  const { cik: rawCik } = await ctx.params;
  const cik = normalizeCik(rawCik);
  if (!cik || !/^\d{10}$/.test(cik)) {
    return NextResponse.json({ error: "机构 CIK 无效" }, { status: 400 });
  }

  const sp = req.nextUrl.searchParams;
  const target = (sp.get("cusip") ?? sp.get("symbol") ?? "").trim().toUpperCase();
  if (!target || target.length > 16) {
    return NextResponse.json({ error: "请提供有效的 cusip 或 symbol 参数" }, { status: 400 });
  }
  const putCall = normalizePutCall(sp.get("putCall"));

  try {
    const result = await getManagerHoldingHistory(cik, target, { putCall });
    return NextResponse.json(result);
  } catch (e) {
    logApiError(
      "equity:institutions:history",
      req,
      "holding history query failed",
      e instanceof Error ? e.name : "error",
      { cik, target },
    );
    return NextResponse.json({ error: "历史持仓曲线读取失败" }, { status: 503 });
  }
}
