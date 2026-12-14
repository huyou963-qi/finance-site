import { NextRequest, NextResponse } from "next/server";
import { logApiError } from "@/lib/observability/logger";
import {
  getQuarterlyConsensus,
  listLatestFilings,
  searchManagers,
} from "@/lib/equity/institutional/query";
import {
  guardInstitutionsApi,
  parseIntParam,
  parseIsoDateParam,
} from "@/lib/equity/institutional/apiGuard";

const VALID_MANAGER_TYPES = new Set([
  "all",
  "passive",
  "active_long",
  "hedge_fund",
  "bank_wealth",
  "sovereign",
  "other",
]);
const VALID_SORT_BY = new Set(["aum", "holdings", "filedAt", "featured"]);
const VALID_CONSENSUS_SCOPES = new Set(["active", "featured", "all"]);

export async function GET(req: NextRequest) {
  const denied = await guardInstitutionsApi(req, "equity:institutions:list");
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const mode = (sp.get("mode") ?? "managers").trim().toLowerCase();

  try {
    if (mode === "filings") {
      const featuredOnly = sp.get("featuredOnly") === "true" || sp.get("featuredOnly") === "1";
      const offset = parseIntParam(sp.get("offset"), 0, 0, 50_000);
      const limit = parseIntParam(sp.get("limit"), 30, 1, 100);
      const result = await listLatestFilings({ featuredOnly, offset, limit });
      return NextResponse.json({ mode: "filings", ...result });
    }

    if (mode === "consensus") {
      const periodEnd = parseIsoDateParam(sp.get("periodEnd"));
      if (periodEnd === null) {
        return NextResponse.json({ error: "报告期日期格式无效" }, { status: 400 });
      }
      const rawScope = (sp.get("scope") ?? "active").trim().toLowerCase();
      const scope = (VALID_CONSENSUS_SCOPES.has(rawScope) ? rawScope : "active") as
        | "active"
        | "featured"
        | "all";
      const limit = parseIntParam(sp.get("limit"), 20, 5, 50);
      const result = await getQuarterlyConsensus({ periodEnd, scope, limit });
      return NextResponse.json({ mode: "consensus", ...result });
    }

    // 默认 mode=managers
    const q = (sp.get("q") ?? "").trim().slice(0, 80);
    const rawType = (sp.get("managerType") ?? "all").trim().toLowerCase();
    const managerType = VALID_MANAGER_TYPES.has(rawType) ? rawType : "all";
    const featuredOnly = sp.get("featuredOnly") === "true" || sp.get("featuredOnly") === "1";
    const curatedOnly = sp.get("curatedOnly") === "true" || sp.get("curatedOnly") === "1";
    const includeTopHoldings = sp.get("includeTopHoldings") === "true" || sp.get("includeTopHoldings") === "1";
    const rawSort = (sp.get("sortBy") ?? "aum").trim();
    const sortBy = (VALID_SORT_BY.has(rawSort) ? rawSort : "aum") as
      | "aum"
      | "holdings"
      | "filedAt"
      | "featured";
    const offset = parseIntParam(sp.get("offset"), 0, 0, 50_000);
    const limit = parseIntParam(sp.get("limit"), 30, 1, 100);

    const result = await searchManagers({
      q,
      managerType,
      featuredOnly,
      curatedOnly,
      sortBy,
      includeTopHoldings,
      offset,
      limit,
    });
    return NextResponse.json({ mode: "managers", ...result });
  } catch (e) {
    logApiError(
      "equity:institutions:list",
      req,
      "institutions query failed",
      e instanceof Error ? e.name : "error",
      { mode },
    );
    return NextResponse.json({ error: "机构持仓数据读取失败" }, { status: 503 });
  }
}
