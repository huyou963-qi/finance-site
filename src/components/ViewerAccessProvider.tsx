"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocalePathname } from "@/i18n/navigation";
import type { AuthUser } from "@/components/UserAccountMenu";

export type InitialViewerAccess = {
  user: AuthUser | null;
  features: string[];
  locked: string[];
  loaded: boolean;
};

type ViewerAccessContextValue = {
  user: AuthUser | null;
  userLoaded: boolean;
  listed: ReadonlySet<string>;
  locked: ReadonlySet<string>;
  featuresLoaded: boolean;
  refresh: () => Promise<void>;
};

const ViewerAccessContext = createContext<ViewerAccessContextValue | null>(null);

function isAuthOrPolicyPath(pathname: string): boolean {
  return (
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    pathname === "/admin/feature-access" ||
    pathname === "/pricing"
  );
}

/**
 * 全站共享的当前登录态与功能导航策略 Context。
 * 由 RootLayout 服务端一次查询注入首屏初值，消除每次路由跳转触发 3–5 次
 * 重复 `/api/auth/me` 与 `/api/access/features` 请求风暴。
 */
export function ViewerAccessProvider({
  initial,
  children,
}: {
  initial: InitialViewerAccess;
  children: ReactNode;
}) {
  const pathname = useLocalePathname();
  const prevPathnameRef = useRef(pathname);
  const [user, setUser] = useState<AuthUser | null>(initial.user);
  const [userLoaded, setUserLoaded] = useState<boolean>(initial.loaded);
  const [listed, setListed] = useState<Set<string>>(() => new Set(initial.features));
  const [locked, setLocked] = useState<Set<string>>(() => new Set(initial.locked));
  const [featuresLoaded, setFeaturesLoaded] = useState<boolean>(initial.loaded);

  // 服务端刷新（router.refresh）带来新 initial 时同步
  useEffect(() => {
    setUser(initial.user);
    setUserLoaded(initial.loaded);
    setListed(new Set(initial.features));
    setLocked(new Set(initial.locked));
    setFeaturesLoaded(initial.loaded);
  }, [initial]);

  const refresh = useCallback(async () => {
    const [meRes, featRes] = await Promise.allSettled([
      fetch("/api/auth/me", { cache: "no-store" }),
      fetch("/api/access/features", { cache: "no-store" }),
    ]);
    if (meRes.status === "fulfilled") {
      if (meRes.value.ok) {
        const j = (await meRes.value.json().catch(() => null)) as { user?: AuthUser } | null;
        setUser(j?.user ?? null);
      } else {
        setUser(null);
      }
      setUserLoaded(true);
    }
    if (featRes.status === "fulfilled" && featRes.value.ok) {
      const j = (await featRes.value.json().catch(() => null)) as
        | { features?: string[]; locked?: string[] }
        | null;
      if (j?.features) {
        setListed(new Set(j.features));
        setLocked(new Set(j.locked ?? []));
        setFeaturesLoaded(true);
      }
    }
  }, []);

  // 首次整页挂载时共享同步一次 `/api/access/features`（与 SSR 初值合并，避免路由切换风暴，同时确保动态策略与测试拦截生效）；
  // 首屏若服务端降级未加载，额外补拉 `/api/auth/me`；常规客户端路由跳转零请求，仅在离开登录/定价/权限配置页时刷新。
  useEffect(() => {
    if (!initial.loaded) {
      void refresh();
      return;
    }
    const ac = new AbortController();
    fetch("/api/access/features", { cache: "no-store", signal: ac.signal })
      .then(async (r) =>
        r.ok ? ((await r.json()) as { features?: string[]; locked?: string[] }) : null,
      )
      .then((j) => {
        if (!ac.signal.aborted && j?.features) {
          setListed(new Set(j.features));
          setLocked(new Set(j.locked ?? []));
          setFeaturesLoaded(true);
        }
      })
      .catch(() => {});
    return () => ac.abort();
  }, [initial.loaded, refresh]);

  useEffect(() => {
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;
    if (prev !== pathname && isAuthOrPolicyPath(prev)) {
      void refresh();
    }
  }, [pathname, refresh]);

  const value = useMemo<ViewerAccessContextValue>(
    () => ({ user, userLoaded, listed, locked, featuresLoaded, refresh }),
    [user, userLoaded, listed, locked, featuresLoaded, refresh],
  );

  return <ViewerAccessContext.Provider value={value}>{children}</ViewerAccessContext.Provider>;
}

export function useViewerAccess(): ViewerAccessContextValue | null {
  return useContext(ViewerAccessContext);
}
