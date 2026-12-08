import { NextRequest, NextResponse } from "next/server";
import { OAuthError } from "@/lib/articles/articleOAuth";
import { registerResearchClient } from "@/lib/researchMcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const bodyLimit = 8 * 1024;

export async function POST(req: NextRequest) {
  try {
    if (!req.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      throw new OAuthError("invalid_client_metadata", "需要 application/json 请求");
    }
    const raw = await req.text();
    if (Buffer.byteLength(raw, "utf8") > bodyLimit) {
      throw new OAuthError("invalid_client_metadata", "注册请求过大", 413);
    }
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { throw new OAuthError("invalid_client_metadata", "JSON 格式无效"); }
    return NextResponse.json(registerResearchClient(payload), {
      status: 201,
      headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
    });
  } catch (error) {
    const e = error instanceof OAuthError ? error : new OAuthError("server_error", "客户端注册服务暂不可用", 500);
    return NextResponse.json({ error: e.code, error_description: e.message }, {
      status: e.status,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
