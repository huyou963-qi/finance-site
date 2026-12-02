import { NextRequest, NextResponse } from "next/server";
import { verifyAdminCredentials } from "@/lib/auth";
import { getAdminUserDetail, updateAdminUser } from "@/lib/auth/adminUsers";
import { adminErrorResponse, requireAdminPermission } from "@/lib/auth/requireAdmin";
import type { Role } from "@/lib/auth/types";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAdminPermission(req, "users:read");
    const { id } = await ctx.params;
    return NextResponse.json(await getAdminUserDetail(id, actor.role));
  } catch (e) {
    const { message, status } = adminErrorResponse(e, { fallbackStatus: 400 });
    return NextResponse.json({ error: message }, { status: message === "用户不存在" ? 404 : status });
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAdminPermission(req, "users:write");
    const { id } = await ctx.params;
    const body = (await req.json()) as {
      email?: string;
      phone?: string;
      role?: Role;
      adminPassword?: string;
      adminTotpCode?: string;
      reason?: string;
    };
    await verifyAdminCredentials(actor.id, body.adminPassword ?? "", body.adminTotpCode ?? "");
    const user = await updateAdminUser(id, actor, {
        email: body.email,
        phone: body.phone,
        role: body.role,
      }, body.reason ?? "");
    return NextResponse.json({ user });
  } catch (e) {
    const { message, status } = adminErrorResponse(e, { fallbackStatus: 400 });
    return NextResponse.json({ error: message }, { status });
  }
}
