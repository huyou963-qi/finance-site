"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  klineDebugLog,
  logCandleSeriesReport,
} from "@/lib/data/klineDebug";
import { mergeKlinePayload } from "@/lib/data/klineMerge";
import {
  KLINE_PAGE_SIZE,
  klineExclusiveCutBeforeOldest,
} from "@/lib/data/klineShared";
import type { KlinePayload } from "@/lib/data/types";
import type { PriceAdjustmentMode } from "@/lib/equity/priceAdjustment";
import { useTr } from "@/i18n/TextProvider";

/** 首屏与每次向左追加的条数（与 /api/data/klines?limit= 一致） */
export const KLINE_INITIAL_LIMIT = KLINE_PAGE_SIZE;

type UseKlinePayloadArgs = {
  symbol: string;
  interval: string;
  source: string;
  priceAdjustment: PriceAdjustmentMode;
  onKlineLoadSuccess?: () => void;
  onAttributionChange?: (text: string | null) => void;
};

/**
 * K 线首屏拉取 + 向左历史追加/merge。
 * 图表实例 refs 仍由 Workspace 持有；本 hook 只管 payload 生命周期。
 */
export function useKlinePayload({
  symbol,
  interval,
  source,
  priceAdjustment,
  onKlineLoadSuccess,
  onAttributionChange,
}: UseKlinePayloadArgs) {
  const tx = useTr();
  const [payload, setPayload] = useState<KlinePayload | null>(null);
  const payloadRef = useRef<KlinePayload | null>(null);
  payloadRef.current = payload;
  const historyExhaustedRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const [hint, setHint] = useState<string | null>(null);
  const [klineError, setKlineError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onKlineLoadSuccessRef = useRef(onKlineLoadSuccess);
  onKlineLoadSuccessRef.current = onKlineLoadSuccess;

  useEffect(() => {
    onAttributionChange?.(hint);
  }, [hint, onAttributionChange]);

  useEffect(() => {
    return () => {
      onAttributionChange?.(null);
    };
  }, [onAttributionChange]);

  useEffect(() => {
    let cancelled = false;
    if (!symbol.trim()) {
      setLoading(false);
      setPayload(null);
      setHint(null);
      setKlineError(null);
      historyExhaustedRef.current = true;
      return;
    }
    historyExhaustedRef.current = false;
    setLoading(true);
    setPayload(null);
    setHint(null);
    setKlineError(null);
    const qs = new URLSearchParams({
      source,
      symbol,
      interval,
      limit: String(KLINE_INITIAL_LIMIT),
      adjust: priceAdjustment,
    });
    fetch(`/api/data/klines?${qs.toString()}`)
      .then(async (r) => {
        if (!r.ok) {
          const j = (await r.json().catch(() => ({}))) as {
            error?: string;
            klineDebugTrace?: Array<{
              scope: string;
              phase: string;
              payload: Record<string, unknown>;
              at: string;
            }>;
          };
          if (j.klineDebugTrace?.length) {
            klineDebugLog("client", "initial_load.server_trace", {
              symbol,
              source,
              trace: j.klineDebugTrace,
            });
          }
          throw new Error(j.error ?? `${r.status}`);
        }
        return r.json() as Promise<KlinePayload>;
      })
      .then((p) => {
        if (cancelled) return;
        setPayload(p);
        setHint(p.attribution ?? null);
        setKlineError(null);
        /**
         * 首屏柱数 < limit 时常仍有更早历史（仅窗口内凑不满一页）；勿仅因 hasMoreOlder:false 锁死。
         */
        if (p.candles.length === 0) {
          historyExhaustedRef.current = true;
        } else if (p.source === "eastmoney" && p.hasMoreOlder === false) {
          historyExhaustedRef.current = true;
        } else if (p.candles.length < KLINE_INITIAL_LIMIT) {
          historyExhaustedRef.current = false;
        } else if (p.hasMoreOlder === false) {
          historyExhaustedRef.current = true;
        } else {
          historyExhaustedRef.current = false;
        }
        logCandleSeriesReport("client", "initial_load", p.candles, interval, {
          symbol,
          source,
          adjust: priceAdjustment,
          payloadSource: p.source,
          hasMoreOlder: p.hasMoreOlder,
          historyExhausted: historyExhaustedRef.current,
        });
        if (p.candles.length > 0) onKlineLoadSuccessRef.current?.();
      })
      .catch((e) => {
        if (cancelled) return;
        klineDebugLog("client", "initial_load.error", {
          symbol,
          source,
          interval,
          message: e instanceof Error ? e.message : String(e),
        });
        setPayload(null);
        setHint(null);
        setKlineError(
          e instanceof Error ? e.message : tx("K 线接口请求失败"),
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, interval, source, priceAdjustment, tx]);

  const loadMoreHistory = useCallback(async () => {
    if (loading || loadingOlderRef.current) {
      klineDebugLog("client",  "loadMore.skip", {
        reason: loading ? "main_loading" : "older_in_flight",
        loading,
        loadingOlder: loadingOlderRef.current,
      });
      return;
    }
    if (historyExhaustedRef.current) {
      klineDebugLog("client",  "loadMore.skip", { reason: "history_exhausted" });
      return;
    }
    const p = payloadRef.current;
    if (!p?.candles.length) {
      klineDebugLog("client",  "loadMore.skip", { reason: "no_payload_candles" });
      return;
    }
    if (p.hasMoreOlder === false) {
      historyExhaustedRef.current = true;
      klineDebugLog("client",  "loadMore.skip", {
        reason: "payload_hasMoreOlder_false",
        hasMoreOlder: p.hasMoreOlder,
      });
      return;
    }
    if (
      p.hasMoreOlder === undefined &&
      p.candles.length < KLINE_INITIAL_LIMIT
    ) {
      historyExhaustedRef.current = true;
      klineDebugLog("client",  "loadMore.skip", {
        reason: "short_first_page_undefined_older",
        n: p.candles.length,
        KLINE_INITIAL_LIMIT,
      });
      return;
    }
    /** 最早柱时间；日线 before 用「该 UTC 日次日 0 点」作 cut，避免漏掉楔内下一交易日 */
    const oldestBarSec = p.candles[0]!.time as number;
    const beforeCut = klineExclusiveCutBeforeOldest(oldestBarSec, interval);
    loadingOlderRef.current = true;
    const qs = new URLSearchParams({
      source,
      symbol,
      interval,
      limit: String(KLINE_PAGE_SIZE),
      before: String(beforeCut),
      adjust: priceAdjustment,
    });
    const url = `/api/data/klines?${qs.toString()}`;
    klineDebugLog("client", "loadMore.fetch", {
      url,
      oldestBarSec,
      oldestBarIso: new Date(oldestBarSec * 1000).toISOString(),
      beforeCutSec: beforeCut,
      beforeCutIso: new Date(beforeCut * 1000).toISOString(),
      source,
      symbol,
      interval,
      hasMoreOlder: p.hasMoreOlder,
      loadedBars: p.candles.length,
    });
    try {
      const r = await fetch(url);
      if (!r.ok) {
        const errText = await r.text().catch(() => "");
        klineDebugLog("client", "loadMore.response_error", {
          status: r.status,
          bodySlice: errText.slice(0, 300),
        });
        return;
      }
      const chunk = (await r.json()) as KlinePayload;
      if (chunk.cache?.state === "stale") {
        setHint(chunk.attribution ?? tx("部分历史行情正在更新，暂用缓存"));
      }
      logCandleSeriesReport("client", "loadMore.chunk", chunk.candles, interval, {
        chunkSource: chunk.source,
        chunkHasMoreOlder: chunk.hasMoreOlder,
        beforeCutSec: beforeCut,
      });
      if (!chunk.candles?.length) {
        historyExhaustedRef.current = true;
        klineDebugLog("client", "loadMore.empty_chunk", {
          chunkHasMoreOlder: chunk.hasMoreOlder,
          beforeCutSec: beforeCut,
        });
        return;
      }
      setPayload((prev) => {
        if (!prev) return chunk;
        const beforeLen = prev.candles.length;
        const merged = mergeKlinePayload(prev, chunk, {
          interval,
          beforeSec: beforeCut,
        });
        /** 向左追加未增加任何柱（时间全部重叠）时视为已无更早数据，防止 IB 等源误判导致死循环 */
        if (merged.candles.length === beforeLen) {
          historyExhaustedRef.current = true;
          klineDebugLog("client", "loadMore.merge_no_growth", {
            beforeLen,
            chunkBars: chunk.candles.length,
            beforeCutSec: beforeCut,
          });
        } else {
          logCandleSeriesReport("client", "loadMore.merged", merged.candles, interval, {
            beforeLen,
            afterLen: merged.candles.length,
            chunkBars: chunk.candles.length,
            chunkHasMoreOlder: chunk.hasMoreOlder,
            mergedHasMoreOlder: merged.hasMoreOlder,
          });
          klineDebugLog("client", "loadMore.merge_ok", {
            beforeLen,
            afterLen: merged.candles.length,
            chunkBars: chunk.candles.length,
          });
        }
        return merged;
      });
      if (chunk.hasMoreOlder === false) historyExhaustedRef.current = true;
    } catch (e) {
      klineDebugLog("client", "loadMore.fetch_throw", {
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      loadingOlderRef.current = false;
    }
  }, [loading, interval, source, symbol, priceAdjustment, tx]);

  const loadMoreHistoryRef = useRef<() => void>(() => {});
  loadMoreHistoryRef.current = () => {
    void loadMoreHistory();
  };

  return {
    payload,
    setPayload,
    payloadRef,
    loading,
    hint,
    setHint,
    klineError,
    historyExhaustedRef,
    loadingOlderRef,
    loadMoreHistory,
    loadMoreHistoryRef,
  };
}
