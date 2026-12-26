"use client";

import { useEffect, useState } from "react";
import { useLocalePathname } from "@/i18n/navigation";
import { FEATURE_CATALOG } from "@/lib/access/featureCatalog";
import { useViewerAccess } from "@/components/ViewerAccessProvider";

/** 首屏乐观值：按目录默认「已上线」的集合，避免脱离 Provider 时空白闪烁。 */
const OPTIMISTIC_LISTED = new Set(
  FEATURE_CATALOG.filter((f) => f.defaults.status === "released").map((f) => f.id),
);
const OPTIMISTIC_LOCKED = new Set(
  FEATURE_CATALOG.filter((f) => f.defaults.status === "released" && f.defaults.proOnly).map(
    (f) => f.id,
  ),
);

export type VisibleFeatures = {
  /** 是否已取回真实策略（false 时用的是默认值） */
  loaded: boolean;
  /** 导航是否展示该入口 */
  can: (featureId: string) => boolean;
  /** 展示但当前身份需要 Pro（导航上加 Pro 标记） */
  locked: (featureId: string) => boolean;
};

/**
 * 读取当前访问者的导航入口。
 * 在 RootLayout 的 ViewerAccessProvider 内直接零请求共享服务端初值；
 * 若在独立测试/预览页脱离 Provider 渲染，则自动回退拉取 `/api/access/features`。
 */
export function useVisibleFeatures(): VisibleFeatures {
  const shared = useViewerAccess();
  const pathname = useLocalePathname();
  const [fallbackState, setFallbackState] = useState<{
    listed: Set<string>;
    locked: Set<string>;
    loaded: boolean;
  }>({ listed: OPTIMISTIC_LISTED, locked: OPTIMISTIC_LOCKED, loaded: false });

  useEffect(() => {
    if (shared) return;
    const ac = new AbortController();
    fetch("/api/access/features", { cache: "no-store", signal: ac.signal })
      .then(async (r) =>
        r.ok ? ((await r.json()) as { features?: string[]; locked?: string[] }) : null,
      )
      .then((j) => {
        if (!ac.signal.aborted && j?.features) {
          setFallbackState({
            listed: new Set(j.features),
            locked: new Set(j.locked ?? []),
            loaded: true,
          });
        }
      })
      .catch(() => {});
    return () => ac.abort();
  }, [shared, pathname]);

  if (shared) {
    return {
      loaded: shared.featuresLoaded,
      can: (featureId: string) => shared.listed.has(featureId),
      locked: (featureId: string) => shared.locked.has(featureId),
    };
  }

  return {
    loaded: fallbackState.loaded,
    can: (featureId: string) => fallbackState.listed.has(featureId),
    locked: (featureId: string) => fallbackState.locked.has(featureId),
  };
}
