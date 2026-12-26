import { NextRequest, NextResponse } from "next/server";
import {
  drainKlineServerDebugRing,
  isKlineDebugEnabled,
  klineDebugLog,
  logCandleSeriesReport,
} from "@/lib/data/klineDebug";
import { parsePriceAdjustmentMode } from "@/lib/equity/priceAdjustment";
import {
  fetchKlinesWithProvider,
  getRegisteredKlineProvider,
  validateKlineWindowForProvider,
} from "@/lib/data/providers/klineProviderRegistry";
import type { KlineFetchWindowOptions } from "@/lib/data/types";
import { resolveEastmoneyInstrument } from "@/lib/data/eastmoneySymbols";
import { normalizeTickerSymbol } from "@/lib/data/tickerSymbolNormalize";
import { findMarketInstrument } from "@/lib/data/marketInstruments";
import { isInternalError, safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

const MAX_KLINE_LIMIT = 2000;

/**
 * GET /api/data/klines?symbol=AAPL&interval=1d&limit=300
 * GET ...&adjust=forward|backward|none   日线/周线由服务端精确复权（拆股事件 + 分红因子）
 * GET ...&before=1690000000              仅拉取早于该 Unix 秒的历史（向左追加）
 * GET ...&fromSec=...&toSec=...          显式区间（与 before 互斥）
 *
 * 美股走 Yahoo；现货黄金及沪深京港代码自动分流到东方财富。
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const source = (sp.get("source") ?? "yahoo").toLowerCase();
  const sym = normalizeTickerSymbol(sp.get("symbol") ?? "") || "AAPL";
  const resolvedSource = findMarketInstrument(sym)?.fredSeriesId ? "fred" : resolveEastmoneyInstrument(sym) ? "eastmoney" : source;
  const interval = sp.get("interval") ?? "1d";
  const limitRaw = sp.get("limit");
  const limitParsed = limitRaw == null || limitRaw === "" ? 300 : Number(limitRaw);
  if (!Number.isFinite(limitParsed) || limitParsed < 1) {
    return NextResponse.json({ error: "limit 须为正整数" }, { status: 400 });
  }
  const limit = Math.min(MAX_KLINE_LIMIT, Math.floor(limitParsed));
  const adjustment = parsePriceAdjustmentMode(sp.get("adjust"));

  const beforeRaw = sp.get("before");
  const fromRaw = sp.get("fromSec");
  const toRaw = sp.get("toSec");

  const hasRange = fromRaw != null && fromRaw !== "" && toRaw != null && toRaw !== "";
  const hasBefore = beforeRaw != null && beforeRaw !== "";

  if ((fromRaw != null && fromRaw !== "") !== (toRaw != null && toRaw !== "")) {
    return NextResponse.json({ error: "fromSec/toSec 须同时提供" }, { status: 400 });
  }

  if (hasBefore && hasRange) {
    return NextResponse.json(
      { error: "before 与 fromSec/toSec 不能同时使用" },
      { status: 400 },
    );
  }

  let windowOpts: KlineFetchWindowOptions = {};
  if (hasRange) {
    const fromN = Number(fromRaw);
    const toN = Number(toRaw);
    if (!Number.isFinite(fromN) || !Number.isFinite(toN) || fromN <= 0 || toN <= 0 || fromN >= toN) {
      return NextResponse.json(
        { error: "fromSec、toSec 须为正数 Unix 秒且 fromSec < toSec" },
        { status: 400 },
      );
    }
    windowOpts = { fromTimeSec: Math.floor(fromN), toTimeSec: Math.floor(toN) };
  } else if (hasBefore) {
    const n = Number(beforeRaw);
    if (!Number.isFinite(n) || n <= 0) {
      return NextResponse.json(
        { error: "before 须为正数 Unix 秒时间戳" },
        { status: 400 },
      );
    }
    windowOpts = { beforeTimeSec: Math.floor(n) };
  }

  if (source !== "yahoo" && source !== "eastmoney" && source !== "fred") {
    return NextResponse.json(
      { error: `未知 source：${source}（支持 yahoo / eastmoney / fred）` },
      { status: 400 },
    );
  }

  const provider = getRegisteredKlineProvider(resolvedSource);
  if (!provider) {
    return NextResponse.json({ error: `${resolvedSource} 提供者未注册` }, { status: 500 });
  }

  const winErr = validateKlineWindowForProvider(provider, windowOpts);
  if (winErr) {
    return NextResponse.json({ error: winErr }, { status: 400 });
  }

  klineDebugLog("api", "request", {
    source: resolvedSource,
    sym,
    interval,
    limit,
    adjust: adjustment,
    before: windowOpts.beforeTimeSec ?? null,
    fromSec: windowOpts.fromTimeSec ?? null,
    toSec: windowOpts.toTimeSec ?? null,
  });

  try {
    const payload = await fetchKlinesWithProvider(provider.id, {
      symbol: sym,
      interval,
      limit,
      adjustment,
      window: windowOpts,
    });

    logCandleSeriesReport("api", "response", payload.candles, interval, {
      resolvedSource,
      payloadSource: payload.source,
      symbol: payload.symbol,
      hasMoreOlder: payload.hasMoreOlder,
      before: windowOpts.beforeTimeSec ?? null,
      adjust: adjustment,
    });

    return NextResponse.json(payload, { headers: {
      // Only the server controls expiry; CDN/browser caching must not obscure freshness.
      "Cache-Control": "no-store",
      "X-Kline-Cache": payload.cache?.state ?? "none",
      ...(payload.cache ? { "X-Kline-Checked-At": payload.cache.checkedAt } : {}),
    } });
  } catch (e) {
    const rawMessage = e instanceof Error ? e.message : "未知错误";
    const internal = isInternalError(e);
    const clientError =
      !internal &&
      (rawMessage.includes("无效") ||
        rawMessage.includes("不支持") ||
        rawMessage.includes("时间范围过大") ||
        rawMessage.includes("未找到") ||
        rawMessage.includes("不能为空"));
    klineDebugLog("api", "route.error", { source: resolvedSource, sym, interval, message: rawMessage });
    if (!clientError) {
      logApiError("data:klines", req, "GET failed", e, { source: resolvedSource, sym, interval });
    }

    const body: {
      error: string;
      klineDebugTrace?: ReturnType<typeof drainKlineServerDebugRing>;
    } = {
      error: safeClientErrorMessage(e, "K 线数据获取失败", { allowPlainErrorMessage: !internal }),
    };
    if (isKlineDebugEnabled()) {
      body.klineDebugTrace = drainKlineServerDebugRing();
    }
    return NextResponse.json(body, { status: clientError ? 400 : internal ? 500 : 502 });
  }
}
