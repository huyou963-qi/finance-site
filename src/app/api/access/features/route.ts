import { NextRequest, NextResponse } from "next/server";
import { featureMapForRequest } from "@/lib/access/featureAccess";
import {
  isTemporaryDatabaseError,
  temporaryDatabaseErrorCode,
} from "@/lib/access/featureGateAvailability";

export const dynamic = "force-dynamic";

/**
 * 当前访问者（含游客）的导航入口：
 * - features：应展示的功能 id（开发中且不可见的已排除）
 * - locked：展示但需要 Pro 的功能 id（导航加 Pro 标记，点进去是注册/升级引导）
 *
 * 策略库短暂不可用时返回 503，不退回默认策略（fail-closed）。
 */
export async function GET(req: NextRequest) {
  try {
    const { listed, locked } = await featureMapForRequest(req);
    return NextResponse.json(
      { features: listed, locked },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (isTemporaryDatabaseError(error)) {
      console.error("[access/features] 权限策略暂时不可用", {
        code: temporaryDatabaseErrorCode(error),
      });
      return NextResponse.json(
        { error: "功能权限暂时无法读取，请稍后重试" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    throw error;
  }
}
