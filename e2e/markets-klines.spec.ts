import { expect, test, type Page } from "@playwright/test";

const DAY = 86_400;
const START = 1_700_000_000;

function klineFixture(adjust: string) {
  const candles = Array.from({ length: 40 }, (_, i) => {
    const close = 180 + i + (adjust === "none" ? 0 : 0.25);
    return {
      time: START + i * DAY,
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
    };
  });
  return {
    source: "yahoo",
    symbol: "AAPL",
    interval: "1d",
    candles,
    volumes: candles.map((_, i) => 1_000_000 + i),
    hasMoreOlder: false,
    attribution: `l3-fixture:${adjust}`,
  };
}

async function collectPageErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (/Failed to load resource|net::ERR_|hydration|宏观序列数读取失败/i.test(text)) return;
    errors.push(text);
  });
  return errors;
}

test("markets loads AAPL klines from fixture and can toggle adjust", async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === "mobile-chrome";
  const errors = await collectPageErrors(page);
  let lastAdjust = "forward";

  await page.route("**/api/data/klines**", async (route) => {
    const url = new URL(route.request().url());
    lastAdjust = url.searchParams.get("adjust") ?? "forward";
    return route.fulfill({ json: klineFixture(lastAdjust) });
  });
  await page.route("**/api/data/symbol-search**", (route) =>
    route.fulfill({
      json: {
        results: [{ symbol: "AAPL", name: "Apple Inc.", exchange: "NASDAQ" }],
      },
    }),
  );
  await page.route("**/api/data/macro**", (route) =>
    route.fulfill({
      json: {
        title: "USREC",
        source: "unified",
        categories: ["2024-01", "2024-02"],
        series: [{ key: "fred:USREC", name: "USREC", data: [0, 0] }],
      },
    }),
  );
  await page.route("**/api/access/features", (route) =>
    route.fulfill({ json: { features: ["macro", "markets"], locked: [] } }),
  );

  await page.goto("/markets?symbol=AAPL", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("AAPL").first()).toBeVisible();
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 20_000 });

  if (mobile) {
    await page.getByRole("button", { name: "设置 ▾", exact: true }).click();
  }
  // Desktop toolbar + mobile settings both mount the control; interact with the visible one.
  const adjust = page.locator('select[aria-label="K 线价格复权"]:visible').first();
  await expect(adjust).toBeVisible();
  await adjust.selectOption("none");
  await expect.poll(() => lastAdjust).toBe("none");
  await expect(page.locator("canvas").first()).toBeVisible();

  await adjust.selectOption("backward");
  await expect.poll(() => lastAdjust).toBe("backward");
  await expect(page.locator("canvas").first()).toBeVisible();

  expect(errors, errors.join("\n")).toEqual([]);
});
