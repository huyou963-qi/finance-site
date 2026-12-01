import type { FeatureGateResult } from "./featureAccess";

const TEMPORARY_DATABASE_ERRORS = new Set(["P1001", "P1002", "P1017", "P2024"]);

/**
 * Prisma 短暂连接/池故障码。
 * KnownRequestError 用 `code`（如 P2024）；InitializationError 用 `errorCode`（P1001/P1002/P1017）。
 */
export function prismaErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const record = error as { code?: unknown; errorCode?: unknown };
  if (typeof record.code === "string") return record.code;
  if (typeof record.errorCode === "string") return record.errorCode;
  return null;
}

/** Prisma 短暂连接/池故障；权限校验必须 fail-closed，不能退回默认策略放行。 */
export function isTemporaryDatabaseError(error: unknown): boolean {
  const code = prismaErrorCode(error);
  return code != null && TEMPORARY_DATABASE_ERRORS.has(code);
}

export function temporaryDatabaseErrorCode(error: unknown): string | null {
  const code = prismaErrorCode(error);
  return code != null && TEMPORARY_DATABASE_ERRORS.has(code) ? code : null;
}

/** 数据库暂时不可用时保持关闭；不能把校验失败当成游客或已授权。 */
export async function checkFeatureGateAvailability(
  featureId: string,
  check: (featureId: string) => Promise<FeatureGateResult>,
  log: (message: string, details: object) => void = console.error,
): Promise<FeatureGateResult | null> {
  try {
    return await check(featureId);
  } catch (error) {
    const code = temporaryDatabaseErrorCode(error);
    if (!code) throw error;
    // 不记录会话 token、数据库连接串或完整 Prisma 查询。
    log("[FeatureGate] 权限校验暂时不可用", { featureId, code });
    return null;
  }
}
