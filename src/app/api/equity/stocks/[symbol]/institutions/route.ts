import { NextRequest, NextResponse } from "next/server";
import { logApiError } from "@/lib/observability/logger";
import { getStockInstitutionalHolders } from "@/lib/equity/institutional/query";
import {
  guardInstitutionsApi,
  parseIntParam,
  parseIsoDateParam,
} from "@/lib/equity/institutional/apiGuard";

type Ctx = { params: Promise<{ symbol: string }> };

const VALID_VIEWS = new Set(["top", "adds", "trims", "featured"]);

export async function GET(req: NextRequest, ctx: Ctx) {
  const denied = await guardInstitutionsApi(req, "equity:stocks:institutions");
  if (denied) return denied;

  const { symbol: rawSymbol } = await ctx.params;
  const symbol = rawSymbol.trim().toUpperCase();
  if (!/^[A-Z0-9.\-]{1,16}$/.test(symbol)) {
    return NextResponse.json({ error: "美股代码无效" }, { status: 400 });
  }

  const sp = req.nextUrl.searchParams;
  const periodEnd = parseIsoDateParam(sp.get("periodEnd"));
  const asOf = parseIsoDateParam(sp.get("asOf"));
  if (periodEnd === null || asOf === null) {
    return NextResponse.json({ error: "日期参数格式无效" }, { status: 400 });
  }

  const rawView = (sp.get("view") ?? "top").trim().toLowerCase();
  const view = (VALID_VIEWS.has(rawView) ? rawView : "top") as "top" | "adds" | "trims" | "featured";
  const activeOnly = sp.get("activeOnly") === "true" || sp.get("activeOnly") === "1";
  const offset = parseIntParam(sp.get("offset"), 0, 0, 10_000);
  const limit = parseIntParam(sp.get("limit"), 50, 1, 100);

  try {
    const result = await getStockInstitutionalHolders(symbol, {
      periodEnd,
      asOf,
      view,
      activeOnly,
      offset,
      limit,
    });
    if (!result) {
      return NextResponse.json({ error: "未知标的" }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (e) {
    logApiError(
      "equity:stocks:institutions",
      req,
      "stock institutional holders query failed",
      e instanceof Error ? e.name : "error",
      { symbol },
    );
    return NextResponse.json({ error: "个股机构持仓读取失败" }, { status: 503 });
  }
}
