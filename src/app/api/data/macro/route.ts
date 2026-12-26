import { NextRequest, NextResponse } from "next/server";
import { parseFredSeriesQuery, parseSeriesQuery } from "@/lib/data/macroCatalog";
import {
  getFredCatalogCached,
  parseUnifiedSeriesQueryWithAllowlist,
} from "@/lib/data/fredCatalog";
import { fetchFredSeriesMultiple } from "@/lib/data/fred";
import { fetchUnifiedMacro } from "@/lib/data/unifiedMacro";
import { fetchWorldBankSeries } from "@/lib/data/worldbank";
import { fetchMdsMacroFromRequest } from "@/lib/data/mdsMacro";
import { isInternalError, safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

const MACRO_CACHE_HEADERS = {
  "Cache-Control": "private, max-age=60, stale-while-revalidate=300",
};

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseOptionalIsoDate(raw: string | null): string | undefined | null {
  if (!raw || !raw.trim()) return undefined;
  const s = raw.trim().slice(0, 10);
  if (!ISO_DAY_RE.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return s;
}

/**
 * GET /api/data/macro?source=worldbank&series=US:FP.CPI.TOTL.ZG,CN:NY.GDP.MKTP.KD.ZG
 * GET /api/data/macro?source=fred&series=CPIAUCSL,UNRATE,FEDFUNDS
 * GET /api/data/macro?source=unified&series=fred:GDPC1,wb:CN:FP.CPI.TOTL.ZG[&from=YYYY-MM-DD&to=YYYY-MM-DD]
 * GET /api/data/macro?source=mds&instruments=<uuid>[,uuid...][&from=YYYY-MM-DD&to=YYYY-MM-DD]
 */
export async function GET(req: NextRequest) {
  const source = req.nextUrl.searchParams.get("source") ?? "worldbank";
  const from = parseOptionalIsoDate(req.nextUrl.searchParams.get("from"));
  const to = parseOptionalIsoDate(req.nextUrl.searchParams.get("to"));
  if (from === null || to === null) {
    return NextResponse.json({ error: "from / to 日期格式须为 YYYY-MM-DD" }, { status: 400 });
  }
  if (from && to && from > to) {
    return NextResponse.json({ error: "from 不能晚于 to" }, { status: 400 });
  }
  const window = from || to ? { from, to } : undefined;

  try {
    if (source === "mds") {
      const instruments = req.nextUrl.searchParams.get("instruments");
      const payload = await fetchMdsMacroFromRequest(instruments, window);
      return NextResponse.json(payload, { headers: MACRO_CACHE_HEADERS });
    }

    if (source === "fred") {
      const raw = req.nextUrl.searchParams.get("series");
      const ids = parseFredSeriesQuery(raw);
      const payload = await fetchFredSeriesMultiple(ids);
      return NextResponse.json(payload, { headers: MACRO_CACHE_HEADERS });
    }

    if (source === "worldbank") {
      const wbParam = req.nextUrl.searchParams.get("series");
      const selections = parseSeriesQuery(wbParam);
      const payload = await fetchWorldBankSeries(selections);
      return NextResponse.json(payload, { headers: MACRO_CACHE_HEADERS });
    }

    if (source === "unified") {
      const raw = req.nextUrl.searchParams.get("series");
      const { allowlist } = await getFredCatalogCached();
      const keys = parseUnifiedSeriesQueryWithAllowlist(raw, allowlist);
      const payload = await fetchUnifiedMacro(keys, allowlist, window);
      return NextResponse.json(payload, { headers: MACRO_CACHE_HEADERS });
    }

    return NextResponse.json(
      { error: `未知 source：${source}（支持 worldbank、fred、unified、mds）` },
      { status: 400 },
    );
  } catch (e) {
    logApiError("data:macro", req, "GET failed", e, { source });
    const internal = isInternalError(e);
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "宏观数据加载失败", { allowPlainErrorMessage: !internal }) },
      { status: internal ? 500 : 502 },
    );
  }
}
