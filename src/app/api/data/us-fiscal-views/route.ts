import { NextRequest, NextResponse } from "next/server";
import { getUsFiscalViews } from "@/lib/data/usFiscalViewsStore";
import { logApiError } from "@/lib/observability/logger";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(req: NextRequest) {
  try {
    return NextResponse.json(await getUsFiscalViews(), {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (error) {
    logApiError("data:us-fiscal-views", req, "load failed", error);
    return NextResponse.json(
      { error: "财政图表暂不可用，请稍后重试" },
      { status: 503 },
    );
  }
}
