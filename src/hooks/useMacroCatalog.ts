"use client";

import { useCallback, useEffect, useState } from "react";
import type { UnifiedCatalogCountry } from "@/lib/data/macroCatalog";
import { localizeCatalogItems } from "@/i18n/dataLabels";
import type { PickLabel } from "@/i18n/dataLabels";

type UseMacroCatalogArgs = {
  tx: (s: string) => string;
  pickLabel: PickLabel;
};

export function useMacroCatalog({ tx, pickLabel }: UseMacroCatalogArgs) {
  const [catalogCountries, setCatalogCountries] = useState<UnifiedCatalogCountry[] | null>(null);
  const [catalogLabelExtras, setCatalogLabelExtras] = useState<Record<string, string>>({});
  const [catalogAllowlist, setCatalogAllowlist] = useState<Set<string> | null>(null);
  const [catalogLoadError, setCatalogLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    function loadCatalog() {
      return fetch("/api/data/fmp-catalog")
        .then(async (r) => {
          const j = (await r.json().catch(() => ({}))) as {
            countries?: UnifiedCatalogCountry[];
            allowlistKeys?: string[];
            labelExtras?: Record<string, string>;
            error?: string;
          };
          if (!r.ok) throw new Error(j.error ?? `${r.status}`);
          return j;
        })
        .then((j) => {
          if (cancelled) return;
          if (Array.isArray(j.countries) && Array.isArray(j.allowlistKeys)) {
            setCatalogCountries(localizeCatalogItems(j.countries, pickLabel));
            setCatalogAllowlist(new Set(j.allowlistKeys));
            setCatalogLabelExtras(
              j.labelExtras && typeof j.labelExtras === "object" ? j.labelExtras : {},
            );
            setCatalogLoadError(null);
          } else {
            throw new Error(tx("目录响应格式异常"));
          }
        })
        .catch((e) => {
          if (cancelled) return;
          setCatalogCountries(null);
          setCatalogAllowlist(null);
          setCatalogLabelExtras({});
          setCatalogLoadError(e instanceof Error ? e.message : tx("加载失败"));
        });
    }
    void loadCatalog();
    return () => {
      cancelled = true;
    };
  }, [tx, pickLabel]);

  const refreshCatalog = useCallback(() => {
    fetch("/api/data/fmp-catalog")
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as {
          countries?: UnifiedCatalogCountry[];
          allowlistKeys?: string[];
          labelExtras?: Record<string, string>;
          error?: string;
        };
        if (!r.ok) throw new Error(j.error ?? `${r.status}`);
        return j;
      })
      .then((j) => {
        if (Array.isArray(j.countries) && Array.isArray(j.allowlistKeys)) {
          setCatalogCountries(localizeCatalogItems(j.countries, pickLabel));
          setCatalogAllowlist(new Set(j.allowlistKeys));
          setCatalogLabelExtras(
            j.labelExtras && typeof j.labelExtras === "object" ? j.labelExtras : {},
          );
          setCatalogLoadError(null);
        }
      })
      .catch(() => {
        /* 刷新失败保留旧目录 */
      });
  }, [pickLabel]);

  const expandAllowlistForKey = useCallback((key: string, label?: string) => {
    setCatalogAllowlist((prev) => {
      const next = new Set(prev ?? []);
      next.add(key);
      return next;
    });
    if (label?.trim()) {
      setCatalogLabelExtras((prev) => ({ ...prev, [key]: label.trim() }));
    }
  }, []);

  const expandAllowlistMany = useCallback(
    (entries: { key: string; label?: string }[]) => {
      setCatalogAllowlist((prev) => {
        const next = new Set(prev ?? []);
        for (const e of entries) next.add(e.key);
        return next;
      });
      setCatalogLabelExtras((prev) => {
        const next = { ...prev };
        for (const e of entries) {
          if (e.label?.trim()) next[e.key] = e.label.trim();
        }
        return next;
      });
    },
    [],
  );

  return {
    catalogCountries,
    catalogLabelExtras,
    catalogAllowlist,
    catalogLoadError,
    refreshCatalog,
    expandAllowlistForKey,
    expandAllowlistMany,
  };
}
