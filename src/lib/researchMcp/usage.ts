import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { chargeMemberUsage, getMemberUsage } from "@/lib/billing/memberUsage";
import { MarketError } from "@/lib/market/schema";

const accountConcurrency = 2;
const callsPerMinute = 20;
const minuteMs = 60_000;
const leaseMs = 5 * minuteMs;
const admissionLockMaxRetries = 3;
const admissionLockBaseDelayMs = 20;

export type AdminExemptionAccount = {
  role?: string | null;
  status?: string | null;
  adminTotpSecret?: string | null;
};

/**
 * 仅依据服务端认证用户对应的数据库记录判定管理员豁免身份：
 * 必须为有效（active）且已启用 MFA 的最高管理员（role === "admin"）。
 * 严禁依赖客户端参数、请求头或 OAuth 连接名称。
 */
export function isResearchAdminExempt(account: AdminExemptionAccount | null | undefined): boolean {
  return Boolean(account && account.role === "admin" && account.status === "active" && account.adminTotpSecret);
}

export type BudgetReason =
  | "request_rate"
  | "account_concurrency"
  | "service_concurrency"
  | "admission_contention"
  | "monthly_quota"
  | "infra_concurrency"
  | "infra_burst_protection";

export type ResearchBudgetErrorDetails = {
  reason: BudgetReason;
  retryAt: string | null;
  retryAfterSeconds: number | null;
  limit?: number;
  used?: number;
  remaining?: number;
  requestedPoints?: number;
  resetAt?: string;
};

export class ResearchBudgetError extends MarketError {
  public readonly adminExempt: boolean;

  constructor(
    code: string,
    message: string,
    public details: ResearchBudgetErrorDetails,
    options?: { adminExempt?: boolean },
  ) {
    super(code, message);
    this.adminExempt = Boolean(options?.adminExempt);
  }
}

function retry(now: Date, earliest: number | null) {
  if (earliest == null) return { retryAt: null, retryAfterSeconds: null };
  const delay = Math.max(1, Math.ceil((earliest - now.getTime()) / 1000));
  return { retryAt: new Date(now.getTime() + delay * 1000).toISOString(), retryAfterSeconds: delay };
}

function positiveInt(raw: string | undefined, fallback: number) {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

const globalConcurrency = () => positiveInt(process.env.RESEARCH_MCP_GLOBAL_CONCURRENCY, 4);
const adminConcurrency = () => positiveInt(process.env.RESEARCH_MCP_ADMIN_CONCURRENCY, 4);
const adminSafetyCallsPerMinute = () => positiveInt(process.env.RESEARCH_MCP_ADMIN_SAFETY_CALLS_PER_MINUTE, 300);
const infraMaxConcurrency = () => Math.max(
  globalConcurrency(),
  positiveInt(process.env.RESEARCH_MCP_INFRA_MAX_CONCURRENCY, globalConcurrency() + adminConcurrency()),
);

export type ResearchUsageSummary =
  | {
    used: number;
    limit: null;
    remaining: null;
    resetAt: Date;
    exempt: true;
    exemptionReason: "admin_role";
    pointsExempt: true;
    businessRateLimitExempt: true;
    accountConcurrency: null;
    callsPerMinute: null;
    rateWindowSeconds: number;
    infraProtection: {
      adminMaxConcurrency: number;
      infraMaxConcurrency: number;
      adminBurstCallsPerMinute: number;
    };
  }
  | {
    used: number;
    limit: number;
    remaining: number;
    resetAt: Date;
    exempt: false;
    pointsExempt: false;
    businessRateLimitExempt: false;
    accountConcurrency: number;
    callsPerMinute: number;
    rateWindowSeconds: number;
  };

export async function getResearchUsage(userId: string): Promise<ResearchUsageSummary> {
  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, status: true, adminTotpSecret: true, researchMcpMonthlyPoints: true },
  });
  const usage = await getMemberUsage(userId, account ?? undefined);
  if (isResearchAdminExempt(account)) {
    return {
      used: usage.used,
      limit: null,
      remaining: null,
      resetAt: usage.resetAt,
      exempt: true,
      exemptionReason: "admin_role",
      pointsExempt: true,
      businessRateLimitExempt: true,
      accountConcurrency: null,
      callsPerMinute: null,
      rateWindowSeconds: 60,
      infraProtection: {
        adminMaxConcurrency: adminConcurrency(),
        infraMaxConcurrency: infraMaxConcurrency(),
        adminBurstCallsPerMinute: adminSafetyCallsPerMinute(),
      },
    };
  }
  return {
    ...usage,
    exempt: false,
    pointsExempt: false,
    businessRateLimitExempt: false,
    accountConcurrency,
    callsPerMinute,
    rateWindowSeconds: 60,
  };
}

export type ResearchBudgetReservation = {
  id: string;
  adminExempt: boolean;
  chargedPoints: number;
};

async function reserveOnce(userId: string, cost: number): Promise<ResearchBudgetReservation> {
  return prisma.$transaction(async tx => {
    // Serialize admission across PM2 processes, then release the lock before running the tool.
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(183661, 1) AS locked`;
    if (!lock?.locked) {
      const now = new Date();
      throw new ResearchBudgetError("BUSY", "服务繁忙，请按返回时间重试", {
        reason: "admission_contention", ...retry(now, now.getTime() + 1000),
      });
    }
    const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    const cutoff = new Date(now.getTime() - minuteMs);
    await tx.researchMcpCall.deleteMany({ where: { startedAt: { lt: cutoff }, leaseUntil: { lte: now } } });

    const account = await tx.user.findUnique({
      where: { id: userId },
      select: { role: true, status: true, adminTotpSecret: true },
    });
    const adminExempt = isResearchAdminExempt(account);

    const active = await tx.researchMcpCall.groupBy({
      by: ["userId"],
      where: { leaseUntil: { gt: now } },
      _count: { _all: true },
    });
    const selfActive = active.find(row => row.userId === userId)?._count._all ?? 0;
    const totalActive = active.reduce((count, row) => count + row._count._all, 0);

    if (adminExempt) {
      // 管理员免除普通会员的业务频率限制、单账号并发限制与月度积分扣减，
      // 仅保留服务端基础设施保护：异常流量熔断 + 独立管理员并发池 + 全站硬并发上限。
      const safetyLimit = adminSafetyCallsPerMinute();
      const recent = await tx.researchMcpCall.count({ where: { userId, startedAt: { gte: cutoff } } });
      if (recent >= safetyLimit) {
        const nextSlot = await tx.researchMcpCall.findFirst({
          where: { userId, startedAt: { gte: cutoff } },
          orderBy: { startedAt: "asc" }, skip: recent - safetyLimit, select: { startedAt: true },
        });
        throw new ResearchBudgetError("BUSY", "短时请求量触发基础设施异常流量保护，请按返回时间重试", {
          reason: "infra_burst_protection",
          limit: safetyLimit,
          used: recent,
          ...retry(now, (nextSlot?.startedAt ?? now).getTime() + minuteMs + 1),
        }, { adminExempt: true });
      }
      const adminLimit = adminConcurrency();
      if (selfActive >= adminLimit) {
        throw new ResearchBudgetError("BUSY", "管理员并发查询已达基础设施保护上限，请按返回时间重试", {
          reason: "infra_concurrency",
          limit: adminLimit,
          used: selfActive,
          ...retry(now, now.getTime() + 1000),
        }, { adminExempt: true });
      }
      const infraLimit = infraMaxConcurrency();
      if (totalActive >= infraLimit) {
        throw new ResearchBudgetError("BUSY", "全站并发查询已达基础设施保护上限，请按返回时间重试", {
          reason: "infra_concurrency",
          limit: infraLimit,
          used: totalActive,
          ...retry(now, now.getTime() + 2000),
        }, { adminExempt: true });
      }

      const id = randomUUID();
      await tx.researchMcpCall.create({ data: { id, userId, startedAt: now, leaseUntil: new Date(now.getTime() + leaseMs) } });
      return { id, adminExempt: true, chargedPoints: 0 };
    }

    const recent = await tx.researchMcpCall.count({ where: { userId, startedAt: { gte: cutoff } } });
    if (recent >= callsPerMinute) {
      const nextSlot = await tx.researchMcpCall.findFirst({
        where: { userId, startedAt: { gte: cutoff } },
        orderBy: { startedAt: "asc" }, skip: recent - callsPerMinute, select: { startedAt: true },
      });
      throw new ResearchBudgetError("RATE_LIMITED", "调用过于频繁，请按返回时间重试", {
        reason: "request_rate", ...retry(now, (nextSlot?.startedAt ?? now).getTime() + minuteMs + 1),
      });
    }
    if (selfActive >= accountConcurrency) {
      throw new ResearchBudgetError("ACCOUNT_BUSY", "当前账号并发已满，请按返回时间重试", {
        reason: "account_concurrency", ...retry(now, now.getTime() + 2000),
      });
    }

    let memberActive = totalActive;
    if (active.length > 0 && typeof tx.user.findMany === "function") {
      const activeUsers = await tx.user.findMany({
        where: { id: { in: active.map(row => row.userId) } },
        select: { id: true, role: true, status: true, adminTotpSecret: true },
      });
      const adminUserIds = new Set(activeUsers.filter(isResearchAdminExempt).map(u => u.id));
      memberActive = active
        .filter(row => !adminUserIds.has(row.userId))
        .reduce((count, row) => count + row._count._all, 0);
    }
    if (memberActive >= globalConcurrency() || totalActive >= infraMaxConcurrency()) {
      throw new ResearchBudgetError("BUSY", "全站查询繁忙，请按返回时间重试", {
        reason: "service_concurrency", ...retry(now, now.getTime() + 3000),
      });
    }

    let chargedPoints = 0;
    if (cost > 0) {
      const { charged, usage: { used, limit, remaining, resetAt } } = await chargeMemberUsage(tx, userId, cost, now);
      if (!charged) {
        throw new ResearchBudgetError("QUOTA_EXCEEDED", cost > limit ? "请求所需点数超过月额度，请缩小查询" : "本期额度不足，请缩小查询或等待重置", {
          reason: "monthly_quota", used, limit, remaining, requestedPoints: cost,
          resetAt: resetAt.toISOString(), ...retry(now, cost > limit ? null : resetAt.getTime()),
        });
      }
      chargedPoints = cost;
    }

    const id = randomUUID();
    await tx.researchMcpCall.create({ data: { id, userId, startedAt: now, leaseUntil: new Date(now.getTime() + leaseMs) } });
    return { id, adminExempt: false, chargedPoints };
  }, { timeout: 3000, maxWait: 1000 });
}

async function reserve(userId: string, cost: number): Promise<ResearchBudgetReservation> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await reserveOnce(userId, cost);
    } catch (error) {
      const isLockContention = error instanceof ResearchBudgetError && error.details.reason === "admission_contention";
      if (!isLockContention || attempt >= admissionLockMaxRetries) throw error;
      await new Promise(resolve => setTimeout(resolve, (attempt + 1) * admissionLockBaseDelayMs));
    }
  }
}

export async function executeWithResearchBudget<T>(
  userId: string,
  cost: number,
  run: (reservation: Omit<ResearchBudgetReservation, "id">) => Promise<T>,
  options?: { onReserved?: (reservation: Omit<ResearchBudgetReservation, "id">) => void },
): Promise<{ value: T; adminExempt: boolean; chargedPoints: number }> {
  const reservation = await reserve(userId, cost);
  const info: Omit<ResearchBudgetReservation, "id"> = {
    adminExempt: reservation.adminExempt,
    chargedPoints: reservation.chargedPoints,
  };
  options?.onReserved?.(info);
  try {
    const value = await run(info);
    return { value, adminExempt: reservation.adminExempt, chargedPoints: reservation.chargedPoints };
  } finally {
    await prisma.researchMcpCall.updateMany({ where: { id: reservation.id }, data: { leaseUntil: new Date(0) } })
      .catch(error => console.error("[research-mcp] lease release failed", error));
  }
}

export async function withResearchBudget<T>(userId: string, cost: number, run: () => Promise<T>): Promise<T> {
  const { value } = await executeWithResearchBudget(userId, cost, run);
  return value;
}
