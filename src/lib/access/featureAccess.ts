import { cookies } from "next/headers";
import { cache as reactCache } from "react";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { logApiError } from "@/lib/observability/logger";
import {
  SESSION_COOKIE_NAME,
  getAccessUserByRequest,
  getAccessUserByToken,
  getHeaderSessionSnapshot,
  type HeaderAuthUser,
} from "@/lib/auth";
import { userHasProAccess } from "@/lib/billing/access";
import type { Role } from "@/lib/auth/types";
import {
  defaultFeatureAccessPolicy,
  featureRuleFor,
  normalizeFeatureAccessPolicy,
  resolveFeatureAccess,
  viewerFeatureMap,
  type FeatureAccessPolicy,
  type FeatureAccessState,
  type FeatureViewer,
  type ViewerFeatureMap,
} from "@/lib/access/featureCatalog";
import {
  GUEST_TRIAL_COOKIE,
  isGuestTrialExpired,
  parseGuestStartedAt,
} from "@/lib/access/guestTrial";

const CACHE_TTL_MS = 15_000;

type PolicyCacheEntry = { policy: FeatureAccessPolicy; at: number };
const globalForFeatureAccess = globalThis as typeof globalThis & {
  __financeFeatureAccessPolicyCache?: PolicyCacheEntry | null;
};

export function invalidateFeatureAccessCache(): void {
  globalForFeatureAccess.__financeFeatureAccessPolicyCache = null;
}

/**
 * 读取策略。库中无行时用代码默认策略；读库失败则抛出原错误（fail-closed），
 * 由 FeatureGate / API 调用方映射为「暂时不可用」，不得退回默认策略放行。
 * 15 秒进程级内存缓存（挂在 globalThis 以保证 Route Handler 与 RSC 分包/测试加载器共享同一份失效状态）。
 */
export async function loadFeatureAccessPolicy(): Promise<FeatureAccessPolicy> {
  const now = Date.now();
  const cached = globalForFeatureAccess.__financeFeatureAccessPolicyCache;
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.policy;
  const row = await prisma.featureAccessPolicy.findUnique({ where: { id: "default" } });
  const policy = row ? normalizeFeatureAccessPolicy(row.policy) : defaultFeatureAccessPolicy();
  globalForFeatureAccess.__financeFeatureAccessPolicyCache = { policy, at: now };
  return policy;
}

export async function saveFeatureAccessPolicy(
  raw: unknown,
  updatedBy?: string | null,
): Promise<FeatureAccessPolicy> {
  const policy = normalizeFeatureAccessPolicy(raw);
  await prisma.featureAccessPolicy.upsert({
    where: { id: "default" },
    create: { id: "default", policy: policy as object, updatedBy: updatedBy ?? null },
    update: { policy: policy as object, updatedBy: updatedBy ?? null },
  });
  invalidateFeatureAccessCache();
  return policy;
}

function guestExpiredFromCookie(raw: string | undefined | null): boolean {
  return isGuestTrialExpired(parseGuestStartedAt(raw));
}

export type AccessUserLike = {
  role: Role;
  plan: string;
  planExpiresAt: Date | null;
  trialEndsAt: Date | null;
};

function toViewer(
  access: AccessUserLike | null,
  guestTrialExpired = false,
): FeatureViewer {
  if (!access) return { role: null, hasProAccess: false, guestTrialExpired };
  const hasProAccess = userHasProAccess(access);
  const trialEnded = Boolean(access.trialEndsAt && access.trialEndsAt.getTime() <= Date.now());
  return { role: access.role === "admin" ? "admin" : "user", hasProAccess, trialEnded };
}

/** 复用已查询的用户权限记录构造 FeatureViewer，避免同一接口内重复查库。 */
export function viewerFromAccessUser(access: AccessUserLike | null, guestTrialExpired = false): FeatureViewer {
  return toViewer(access, guestTrialExpired);
}

/** 服务端组件 / 页面守卫用：从 cookie 解析访问者身份。 */
export const getViewerFromCookies = reactCache(async (): Promise<FeatureViewer> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE_NAME)?.value ?? null;
  const access = await getAccessUserByToken(token);
  const guestTrialExpired = guestExpiredFromCookie(jar.get(GUEST_TRIAL_COOKIE)?.value);
  return toViewer(access, guestTrialExpired);
});

/** Route Handler 用：单查询解析访问者身份与套餐权限。 */
export async function getViewerFromRequest(req: NextRequest): Promise<FeatureViewer> {
  const [access, guestTrialExpired] = [
    await getAccessUserByRequest(req),
    guestExpiredFromCookie(req.cookies.get(GUEST_TRIAL_COOKIE)?.value),
  ];
  return toViewer(access, guestTrialExpired);
}

export type FeatureGateResult = {
  allowed: boolean;
  released?: boolean;
  /** 未通过时的原因：hidden（开发中）/ needs-register（游客）/ needs-upgrade（普通用户） */
  state: FeatureAccessState;
  viewer: FeatureViewer;
};

/** 页面守卫：`const gate = await checkFeatureAccess("weekly")`。 */
export async function checkFeatureAccess(featureId: string): Promise<FeatureGateResult> {
  const [policy, viewer] = await Promise.all([
    loadFeatureAccessPolicy(),
    getViewerFromCookies(),
  ]);
  const state = resolveFeatureAccess(policy, featureId, viewer);
  return { allowed: state === "allowed", released: featureRuleFor(policy, featureId)?.status === "released", state, viewer };
}

/** 根布局服务端一次性解析当前访问者账号与功能导航策略，通过 ViewerAccessProvider 注入客户端。 */
export const getInitialViewerAccessFromCookies = reactCache(async (): Promise<{
  user: HeaderAuthUser | null;
  features: string[];
  locked: string[];
  loaded: boolean;
}> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE_NAME)?.value ?? null;
  const guestTrialExpired = guestExpiredFromCookie(jar.get(GUEST_TRIAL_COOKIE)?.value);
  try {
    const [{ authUser, access }, policy] = await Promise.all([
      getHeaderSessionSnapshot(token),
      loadFeatureAccessPolicy(),
    ]);
    const viewer = toViewer(access, guestTrialExpired);
    const map = viewerFeatureMap(policy, viewer);
    return {
      user: authUser,
      features: [...map.listed],
      locked: [...map.locked],
      loaded: true,
    };
  } catch {
    const fallbackMap = viewerFeatureMap(defaultFeatureAccessPolicy(), {
      role: null,
      hasProAccess: false,
      guestTrialExpired,
    });
    return {
      user: null,
      features: [...fallbackMap.listed],
      locked: [...fallbackMap.locked],
      loaded: false,
    };
  }
});

/** 当前访问者的导航入口（listed）与需要 Pro 的入口（locked）。 */
export async function featureMapForRequest(req: NextRequest): Promise<ViewerFeatureMap> {
  const [policy, viewer] = await Promise.all([
    loadFeatureAccessPolicy(),
    getViewerFromRequest(req),
  ]);
  return viewerFeatureMap(policy, viewer);
}

/**
 * 统一 API 功能门禁（fail-closed：策略读取失败返回 503，未开放或无权限返回 403）。
 * 用于确保 IN_DEVELOPMENT / Pro 专属功能的后端接口与前端页面门禁一致。
 */
export async function guardFeatureApi(
  req: NextRequest,
  featureId: string,
  logTag: string,
  deniedMessage = "该功能暂未开放或需要相应权限",
): Promise<NextResponse | null> {
  try {
    const [policy, viewer] = await Promise.all([
      loadFeatureAccessPolicy(),
      getViewerFromRequest(req),
    ]);
    const state = resolveFeatureAccess(policy, featureId, viewer);
    if (state !== "allowed") {
      return NextResponse.json({ error: deniedMessage, code: state }, { status: 403 });
    }
    return null;
  } catch (e) {
    logApiError(logTag, req, "feature access check failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ error: "权限服务暂时不可用" }, { status: 503 });
  }
}
