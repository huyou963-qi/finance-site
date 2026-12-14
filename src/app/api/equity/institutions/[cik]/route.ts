import { NextRequest, NextResponse } from "next/server";
import { logApiError } from "@/lib/observability/logger";
import { normalizeCik } from "@/lib/quant/thirteenF";
import { getManagerPortfolio } from "@/lib/equity/institutional/query";
import type { PositionAction } from "@/lib/equity/institutional/effectivePortfolio";
import {
  guardInstitutionsApi,
  parseIntParam,
  parseIsoDateParam,
} from "@/lib/equity/institutional/apiGuard";

type Ctx = { params: Promise<{ cik: string }> };

const VALID_ACTIONS = new Set(["all", "new", "add", "trim", "sold", "unchanged", "reappeared"]);
const VALID_ASSET_KINDS = new Set(["all", "stock", "option"]);

export async function GET(req: NextRequest, ctx: Ctx) {
  const denied = await guardInstitutionsApi(req, "equity:institutions:detail");
  if (denied) return denied;

  const { cik: rawCik } = await ctx.params;
  const cik = normalizeCik(rawCik);
  if (!cik || !/^\d{10}$/.test(cik)) {
    return NextResponse.json({ error: "机构 CIK 无效" }, { status: 400 });
  }

  const sp = req.nextUrl.searchParams;
  const periodEnd = parseIsoDateParam(sp.get("periodEnd"));
  const asOf = parseIsoDateParam(sp.get("asOf"));
  if (periodEnd === null || asOf === null) {
    return NextResponse.json({ error: "日期参数格式无效" }, { status: 400 });
  }

  const rawAction = (sp.get("action") ?? "all").trim().toLowerCase();
  const action = (VALID_ACTIONS.has(rawAction) ? rawAction : "all") as "all" | PositionAction;
  const rawAsset = (sp.get("assetKind") ?? "all").trim().toLowerCase();
  const assetKind = (VALID_ASSET_KINDS.has(rawAsset) ? rawAsset : "all") as "all" | "stock" | "option";
  const q = (sp.get("q") ?? "").trim().slice(0, 64);
  const rawSymbols = sp.get("symbols");
  const symbols = rawSymbols
    ? [
        ...new Set(
          rawSymbols
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter((s) => /^[A-Z0-9.\-]{1,16}$/.test(s)),
        ),
      ].slice(0, 50)
    : undefined;
  const offset = parseIntParam(sp.get("offset"), 0, 0, 50_000);
  const limit = parseIntParam(sp.get("limit"), 100, 1, 200);

  try {
    const result = await getManagerPortfolio(cik, {
      periodEnd,
      asOf,
      action,
      assetKind,
      q,
      symbols,
      offset,
      limit,
    });
    if (!result) {
      return NextResponse.json({ error: "未找到该机构的 13F 持仓记录" }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (e) {
    logApiError(
      "equity:institutions:detail",
      req,
      "manager portfolio query failed",
      e instanceof Error ? e.name : "error",
      { cik },
    );
    return NextResponse.json({ error: "机构组合数据读取失败" }, { status: 503 });
  }
}
