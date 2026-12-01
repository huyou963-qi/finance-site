import { expect, test, type Page } from "@playwright/test";

const CATEGORIES = ["2023-01", "2023-02", "2024-01", "2024-02", "2025-01", "2025-02"];
const SELECTED_KEYS = Array.from({ length: 24 }, (_, i) => `fred:L3_SERIES_${i}`);
const TEMPLATE_ID = "e2e-large-template";

function buildLargeTemplate() {
  const slotAssignment: Record<string, number | null> = {};
  for (const [index, key] of SELECTED_KEYS.entries()) {
    slotAssignment[key] = index % 6;
  }
  const derivedCalcs = [
    {
      id: "spread-0-1",
      name: "S0-S1",
      leftKey: SELECTED_KEYS[0]!,
      rightKey: SELECTED_KEYS[1]!,
      op: "sub",
    },
    {
      id: "ratio-2-3",
      name: "S2/S3",
      leftKey: SELECTED_KEYS[2]!,
      rightKey: SELECTED_KEYS[3]!,
      op: "div",
    },
    {
      id: "sum-4-5",
      name: "S4+S5",
      leftKey: SELECTED_KEYS[4]!,
      rightKey: SELECTED_KEYS[5]!,
      op: "add",
    },
  ];
  for (const calc of derivedCalcs) {
    slotAssignment[`calc:${calc.id}`] = 0;
  }
  return {
    id: TEMPLATE_ID,
    name: "E2E 大模板",
    description: "L3 large-template fixture",
    selectedKeys: SELECTED_KEYS,
    selectedListItems: SELECTED_KEYS.map((key) => ({ type: "series" as const, key })),
    layoutMode: 6 as const,
    slotAssignment,
    seriesVisualMap: {},
    seriesCalcConfigMap: {},
    derivedCalcs,
    displayConfig: {
      showLegend: true,
      legendPosition: "bottom" as const,
      showGridLines: true,
      showTooltip: true,
    },
  };
}

function macroPayload() {
  return {
    title: "L3 large template",
    source: "unified",
    categories: CATEGORIES,
    series: SELECTED_KEYS.map((key, i) => ({
      key,
      name: `Series ${i}`,
      data: CATEGORIES.map((_, j) => 100 + i + j),
    })),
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

test("large macro template renders six charts without page errors", async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === "mobile-chrome";
  const errors = await collectPageErrors(page);
  const template = buildLargeTemplate();

  await page.route("**/api/tools/macro-chart-prefs", (route) =>
    route.fulfill({
      json: {
        prefs: {
          version: 2,
          ...template,
          activeTemplateId: TEMPLATE_ID,
          templates: [template],
        },
        builtinTemplateOverrides: { [TEMPLATE_ID]: template },
      },
    }),
  );
  await page.route("**/api/data/macro**", async (route) => {
    const url = new URL(route.request().url());
    if ((url.searchParams.get("series") ?? "").includes("USREC")) {
      return route.fulfill({
        json: {
          title: "USREC",
          source: "unified",
          categories: CATEGORIES,
          series: [{ key: "fred:USREC", name: "USREC", data: CATEGORIES.map(() => 0) }],
        },
      });
    }
    return route.fulfill({ json: macroPayload() });
  });
  await page.route("**/api/data/macro-regime-bands", (route) =>
    route.fulfill({ json: { bands: [] } }),
  );
  await page.route("**/api/access/features", (route) =>
    route.fulfill({
      json: { features: ["macro", "markets"], locked: [] },
    }),
  );

  await page.goto("/macro", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "提取数据", exact: true }).click();
  await (
    mobile
      ? page.getByRole("button", { name: "图表", exact: true })
      : page.getByRole("tab", { name: "图表", exact: true })
  ).click();

  const charts = page.locator(".echarts-for-react:visible");
  await expect(charts).toHaveCount(6);
  await expect(charts.nth(0)).toBeVisible();

  if (mobile) {
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
  }

  expect(errors, errors.join("\n")).toEqual([]);
});
