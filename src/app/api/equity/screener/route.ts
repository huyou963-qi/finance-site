import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardFeatureApi } from "@/lib/access/featureAccess";
import { apiErrorResponse } from "@/lib/api/eventAuth";
import { allowRateLimit } from "@/lib/errorReports/rateLimit";
import { extractClientIp } from "@/lib/http/securityPolicy";
import type { ScreenerConfig } from "@/lib/quant/screener";
import { listFactorDates, runScreenerQuery } from "@/lib/quant/screenerData";

const SCREENER_RATE_LIMIT_MAX = 30;
const SCREENER_RATE_LIMIT_WINDOW_MS = 60_000;

const screenerConfigSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date 格式须为 YYYY-MM-DD").nullable().optional(),
  universe: z
    .object({
      sectors: z.array(z.string().max(80)).max(30).optional(),
      gicsIndustries: z.array(z.string().max(120)).max(100).optional(),
      gicsSubIndustries: z.array(z.string().max(160)).max(200).optional(),
      minMarketCap: z.number().finite().nonnegative().nullable().optional(),
    })
    .optional(),
  conditions: z
    .array(
      z.object({
        factorKey: z.string().min(1).max(64),
        metric: z.enum(["value", "zscore", "sectorZscore", "percentile"]),
        op: z.enum(["gte", "lte", "between"]),
        bounds: z.object({
          min: z.number().finite().nullable().optional(),
          max: z.number().finite().nullable().optional(),
        }),
      }),
    )
    .max(30),
  ranking: z.object({
    mode: z.enum(["single", "composite"]),
    sortFactor: z.string().max(64).nullable().optional(),
    weights: z
      .array(
        z.object({
          factorKey: z.string().min(1).max(64),
          weight: z.number().finite(),
          metric: z.enum(["zscore", "sectorZscore"]).optional(),
        }),
      )
      .max(30)
      .optional(),
    topN: z.number().int().min(1).max(2000).nullable().optional(),
  }),
});

/** 截面元信息：可选期列表（与 equity 读 API 一致，受功能门禁控制） */
export async function GET(req: NextRequest) {
  try {
    const denied = await guardFeatureApi(req, "quant-screener", "equity:screener");
    if (denied) return denied;
    const dates = await listFactorDates();
    return NextResponse.json({
      dates,
      latest: dates.length ? dates[dates.length - 1] : null,
    });
  } catch (e) {
    const { msg, status } = apiErrorResponse(e);
    return NextResponse.json({ error: msg }, { status });
  }
}

/** 执行选股查询；body = ScreenerConfig */
export async function POST(req: NextRequest) {
  try {
    const denied = await guardFeatureApi(req, "quant-screener", "equity:screener");
    if (denied) return denied;

    const ip = extractClientIp(req);
    if (!allowRateLimit(`equity:screener:${ip}`, SCREENER_RATE_LIMIT_MAX, SCREENER_RATE_LIMIT_WINDOW_MS)) {
      return NextResponse.json(
        { error: "选股查询过于频繁，请稍后再试" },
        { status: 429, headers: { "Retry-After": String(SCREENER_RATE_LIMIT_WINDOW_MS / 1000) } },
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = screenerConfigSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "选股参数格式不正确" }, { status: 400 });
    }
    const result = await runScreenerQuery(parsed.data as ScreenerConfig);
    return NextResponse.json(result);
  } catch (e) {
    const { msg, status } = apiErrorResponse(e);
    return NextResponse.json({ error: msg }, { status });
  }
}
