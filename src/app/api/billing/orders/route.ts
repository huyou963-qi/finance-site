import { readBillingConfig, audienceForUser } from "@/lib/billing/configStore";
import { quotePrice, membershipProducts } from "@/lib/billing/config";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { getUserByRequest } from "@/lib/auth";
import { checkoutMethods } from "@/lib/billing/zpay";
import { listOrdersForUser } from "@/lib/billing/orders";
import { PLAN_FEATURES, TRIAL_DAYS } from "@/lib/billing/pricing";

export async function GET(req: NextRequest) {
  const user = await getUserByRequest(req);
  const config = await readBillingConfig();
  const { audience, firstAvailable } = await audienceForUser(prisma, user?.id);
  const offers = membershipProducts.map(product => quotePrice(config.live, config.revision, product, audience, firstAvailable)).filter(p => p.enabled);
  const catalog = {
    offers,
    trialDays: TRIAL_DAYS,
    monthlyCny: config.live.plans[0].price,
    yearlyCny: config.live.plans[2].price,
    yearlyListCny: config.live.plans[0].price * 12,
    yearlyDiscount: Math.max(0, 1 - config.live.plans[2].price / (config.live.plans[0].price * 12)),
    features: PLAN_FEATURES,
    onlineMethods: checkoutMethods(),
  };
  if (!user) {
    return NextResponse.json({ ...catalog, orders: [] }, { headers: { "Cache-Control": "no-store" } });
  }
  const orders = await listOrdersForUser(user.id);
  return NextResponse.json({ ...catalog, orders }, { headers: { "Cache-Control": "no-store" } });
}
