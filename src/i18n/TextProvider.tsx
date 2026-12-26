"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { makeTr, type TextDict, type Tr } from "@/i18n/text";

const TextDictContext = createContext<TextDict | null>(null);

/**
 * 支持根布局 + 路由 Segment 嵌套注入：
 * 根布局只注 common（~1 KB），各业务路由布局按需叠加各自模块字典，避免全站下发 675 KB。
 */
export function TextProvider({ dict, children }: { dict: TextDict | null; children: ReactNode }) {
  const parent = useContext(TextDictContext);
  const merged = useMemo(() => {
    if (!dict) return parent;
    if (!parent) return dict;
    return { ...parent, ...dict };
  }, [parent, dict]);
  return <TextDictContext.Provider value={merged}>{children}</TextDictContext.Provider>;
}

/** 功能页文案：`const tr = useTr(); tr("宏观数据")` */
export function useTr(): Tr {
  const dict = useContext(TextDictContext);
  return useMemo(() => makeTr(dict), [dict]);
}
