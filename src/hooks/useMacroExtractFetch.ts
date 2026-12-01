"use client";

import { useEffect, useState } from "react";
import type { MacroPayload } from "@/lib/data/types";
import {
  usrecSeriesToBands,
  type NberRecessionBand,
} from "@/lib/data/nberRecessionBands";
import {
  type MacroRegimeBand,
} from "@/lib/data/macroRegimeBands";
import { localizeMacroPayload } from "@/i18n/dataLabels";
import type { PickLabel } from "@/i18n/dataLabels";

type UseMacroExtractFetchArgs = {
  showRecessionShading: boolean;
  regimeShadingEnabled: boolean;
  pickLabel: PickLabel;
  tx: (s: string) => string;
};

export function useMacroExtractFetch({
  showRecessionShading,
  regimeShadingEnabled,
  pickLabel,
  tx,
}: UseMacroExtractFetchArgs) {
  const [payload, setPayload] = useState<MacroPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestedQuery, setRequestedQuery] = useState<string | null>(null);
  /** 每次提取递增，保证同一 query 也会重新拉取（替代「先置 null 再 setTimeout」） */
  const [extractNonce, setExtractNonce] = useState(0);
  /** URL `?mds=` 或程序化加载本地库序列时使用 */
  const [requestedMdsInstruments, setRequestedMdsInstruments] = useState<string | null>(null);
  const [extractedSet, setExtractedSet] = useState<Set<string>>(new Set());
  const [recessionBands, setRecessionBands] = useState<NberRecessionBand[]>([]);
  const [regimeBands, setRegimeBands] = useState<MacroRegimeBand[]>([]);

  useEffect(() => {
    const mdsRaw = requestedMdsInstruments?.trim();
    const unifiedRaw = requestedQuery?.trim();
    if (!mdsRaw && !unifiedRaw) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    const url = mdsRaw
      ? `/api/data/macro?source=mds&instruments=${encodeURIComponent(mdsRaw)}`
      : `/api/data/macro?source=unified&series=${encodeURIComponent(unifiedRaw!)}`;

    fetch(url)
      .then(async (r) => {
        if (!r.ok) {
          const j = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? `${r.status}`);
        }
        return r.json() as Promise<MacroPayload>;
      })
      .then((data) => {
        if (cancelled) return;
        setPayload(localizeMacroPayload(data, pickLabel));
        if (data.source === "mds") {
          const keys = data.series.map((s) => s.key).filter(Boolean) as string[];
          if (keys.length > 0) setExtractedSet(new Set(keys));
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setPayload(null);
        setError(
          e instanceof Error
            ? e.message
            : mdsRaw
              ? tx("无法加载本地宏观数据")
              : tx("无法加载数据（请检查网络或上游服务）"),
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [requestedMdsInstruments, requestedQuery, extractNonce, tx, pickLabel]);

  /** 勾选「美国衰退」时拉取 FRED USREC，压成 NBER 区间供时序图 markArea */
  useEffect(() => {
    if (!showRecessionShading) return;
    if (recessionBands.length > 0) return;

    let cancelled = false;
    fetch("/api/data/macro?source=unified&series=fred:USREC")
      .then(async (r) => {
        if (!r.ok) {
          const j = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? `${r.status}`);
        }
        return r.json() as Promise<MacroPayload>;
      })
      .then((data) => {
        if (cancelled) return;
        const series = data.series.find((s) => s.key === "fred:USREC") ?? data.series[0];
        if (!series) {
          setRecessionBands([]);
          return;
        }
        setRecessionBands(usrecSeriesToBands(data.categories, series.data));
      })
      .catch(() => {
        if (!cancelled) setRecessionBands([]);
      });

    return () => {
      cancelled = true;
    };
  }, [showRecessionShading, recessionBands.length]);

  /** Regime 模板启用时，直接从 mds.MacroRegime 读取并压缩四象限连续区间。 */
  useEffect(() => {
    if (!regimeShadingEnabled || regimeBands.length > 0) return;
    let cancelled = false;
    fetch("/api/data/macro-regime-bands")
      .then(async (response) => {
        if (!response.ok) {
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `${response.status}`);
        }
        return response.json() as Promise<{ bands: MacroRegimeBand[] }>;
      })
      .then((body) => {
        if (!cancelled) setRegimeBands(body.bands);
      })
      .catch(() => {
        if (!cancelled) setRegimeBands([]);
      });
    return () => {
      cancelled = true;
    };
  }, [regimeShadingEnabled, regimeBands.length]);

  return {
    payload,
    setPayload,
    loading,
    setLoading,
    error,
    setError,
    requestedQuery,
    setRequestedQuery,
    extractNonce,
    setExtractNonce,
    requestedMdsInstruments,
    setRequestedMdsInstruments,
    extractedSet,
    setExtractedSet,
    recessionBands,
    setRecessionBands,
    regimeBands,
  };
}
