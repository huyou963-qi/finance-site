import { NextRequest, NextResponse } from "next/server";
import { adminErrorResponse, requireAdminPermission } from "@/lib/auth/requireAdmin";
import { getUserLifecycleAnalytics } from "@/lib/auth/userLifecycleAnalytics";

export async function GET(req: NextRequest) {
  try {
    await requireAdminPermission(req, "analytics:read");
    return NextResponse.json(await getUserLifecycleAnalytics(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const { message, status } = adminErrorResponse(error, { fallbackMessage: "加载失败" });
    return NextResponse.json({ error: message }, { status });
  }
}
