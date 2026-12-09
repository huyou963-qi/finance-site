import { expect, test, type Page } from "@playwright/test";

const SMOKE_USER = process.env.L3_E2E_USERNAME ?? "l3smoke";
const SMOKE_PASS = process.env.L3_E2E_PASSWORD ?? "L3SmokePass1!";

async function loginAsSmokeUser(page: Page): Promise<void> {
  await page.goto("/auth", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "登录" }).click();
  await page.getByPlaceholder("用户名 / 手机号 / 邮箱").fill(SMOKE_USER);
  await page.getByPlaceholder("请输入密码").fill(SMOKE_PASS);
  await Promise.all([
    page.waitForURL((url) => url.pathname === "/", { timeout: 20_000 }),
    page.locator("form").getByRole("button", { name: "登录", exact: true }).click(),
  ]);
}

async function clickToolbarAction(page: Page, mobile: boolean, name: string): Promise<void> {
  if (mobile) {
    const summary = page.locator('summary[aria-label="更多操作"]');
    await summary.click();
    await page.locator("details").getByRole("button", { name, exact: true }).click();
  } else {
    await page.getByRole("button", { name, exact: true }).first().click();
  }
}

type QueryColumn = { key: string; indicatorId: string; params?: Record<string, unknown> };

function buildFixtureResponse(symbols: string[], columns: QueryColumn[]) {
  return {
    rows: symbols.map((symbol) => ({
      symbol, name: "Apple Inc.",
      cells: Object.fromEntries(columns.map(({ key }) => [key, { v: 1, s: "ok" }]))
    })),
    ignored: [], generatedAt: "2026-12-06T00:00:00.000Z",
  };
}

test("batch periods update only eligible template columns and save the expanded configuration", async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === "mobile-chrome";
  await loginAsSmokeUser(page);
  await page.evaluate(() => localStorage.setItem("gekko.stockData.draft.v1", JSON.stringify({
    stocks: [{ symbol: "AAPL", name: "Apple Inc." }],
    columns: [
      { key: "name", indicatorId: "sec.name", params: {} },
      { key: "revenue", indicatorId: "fs.revenue", params: { period: { kind: "latestQ" }, basis: "single" } },
      { key: "roe", indicatorId: "ratio.roeTtm", params: { period: { kind: "latestQ" } } },
      { key: "pe", indicatorId: "val.pe", params: { asOf: { kind: "latest" } } },
      { key: "rsi", indicatorId: "tech.rsi14", params: { asOf: { kind: "latest" }, adjust: "none" } },
      { key: "returns", indicatorId: "px.rangeReturn", params: { range: { kind: "preset", preset: "1y" }, adjust: "forward" } },
    ],
  })));
  await page.route("**/api/equity/stock-data/query", (route) => {
    const { symbols, columns } = route.request().postDataJSON() as { symbols: string[]; columns: QueryColumn[] };
    return route.fulfill({ json: buildFixtureResponse(symbols, columns) });
  });
  await page.goto("/equity/data", { waitUntil: "domcontentloaded" });
  const openEditor = () => clickToolbarAction(page, mobile, "批量设置期间");
  const editor = page.getByRole("dialog", { name: "批量设置期间" });
  const apply = editor.getByRole("button", { name: "应用到当前模板" });
  await openEditor();
  await expect(editor.getByText("已加入模板的财务指标")).toBeVisible();
  await expect(editor.getByRole("checkbox")).toHaveCount(3);
  await expect(editor.getByRole("checkbox", { name: /市盈率|证券名称/ })).toHaveCount(0);
  await editor.getByLabel("起始财年").selectOption("2000");
  await expect(apply).toBeDisabled();
  await editor.getByLabel("起始财年").selectOption("2024");
  await editor.getByLabel("起始季度").selectOption("3");
  await editor.getByLabel("结束财年").selectOption("2025");
  await editor.getByLabel("结束季度").selectOption("2");
  await expect(editor.getByText(/总列数 6 → 12/)).toBeVisible();
  await apply.click();
  await expect(editor).not.toBeVisible();

  await openEditor();
  await editor.getByRole("button", { name: "取值截止日" }).click();
  await editor.getByLabel("取值方式").selectOption("month");
  await editor.getByLabel("开始日期").fill("2024-04-01");
  await editor.getByLabel("结束日期").fill("2024-06-30");
  expect(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await expect(editor.getByText(/总列数 12 → 16/)).toBeVisible();
  await apply.click();

  await openEditor();
  await editor.getByRole("button", { name: "统计区间" }).click();
  await editor.getByLabel("统计区间").selectOption("ytd");
  await apply.click();
  await expect(page.getByText(/有未刷新的改动/)).toBeVisible();
  const [request] = await Promise.all([
    page.waitForRequest((req) => req.url().endsWith("/api/equity/stock-data/query") && req.method() === "POST"),
    page.getByRole("button", { name: "提取数据", exact: true }).first().click(),
  ]);
  const { columns } = request.postDataJSON() as { columns: QueryColumn[] };
  expect(columns).toHaveLength(16);
  expect(columns[0]).toMatchObject({ key: "name", indicatorId: "sec.name", params: {} });
  expect(columns.filter((col) => col.indicatorId === "fs.revenue").map((col) => col.params?.period)).toEqual([
    { kind: "FQ", year: 2024, q: 3 }, { kind: "FQ", year: 2024, q: 4 },
    { kind: "FQ", year: 2025, q: 1 }, { kind: "FQ", year: 2025, q: 2 },
  ]);
  expect(columns.filter((col) => col.indicatorId === "tech.rsi14").map((col) => col.params)).toEqual(
    ["2024-04-30", "2024-05-31", "2024-06-30"].map((date) => ({ asOf: { kind: "date", date }, adjust: "none" })),
  );
  expect(columns.at(-1)?.params?.range).toEqual({ kind: "preset", preset: "ytd" });

  await clickToolbarAction(page, mobile, "保存模板");
  const save = page.getByRole("dialog", { name: "保存模板" });
  await save.getByLabel("模板名称").fill(`E2E期间-${testInfo.project.name}-${Date.now()}`);
  const saved = page.waitForResponse((res) => res.url().endsWith("/api/equity/stock-data/templates") && res.request().method() === "POST");
  await save.getByRole("button", { name: "保存", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText(/16\/50 列/)).toBeVisible();
});

test("stock charts share the stock pool, edit both axes and save with a template", async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === "mobile-chrome";
  await loginAsSmokeUser(page);
  await page.route("**/api/access/features", (route) => route.fulfill({
    json: { features: ["equity-stock-data", "equity-stock-data-charts"], locked: [] },
  }));
  await page.route("**/api/equity/stock-data/charts", (route) => {
    const { chart, symbols } = route.request().postDataJSON() as {
      symbols: string[]; chart: { primary: { indicatorId: string }; secondary?: { indicatorId: string }; frequency: string };
    };
    const fiscal = chart.frequency === "quarter";
    const series = [chart.primary, chart.secondary].flatMap((metric, index) => !metric ? [] : symbols.map((symbol) => ({
      key: `${index}:${symbol}`, symbol, indicatorId: metric.indicatorId, axis: index ? "right" : "left",
      unit: metric.indicatorId === "fs.grossMargin" ? "pct" : index ? "pct" : "number",
      points: [{ value: index ? 0.4 : 100, status: "ok", actualDate: "2025-09-27" }, { value: index ? 0.45 : 120, status: "ok" }],
    })));
    return route.fulfill({ json: {
      categories: fiscal ? ["FY2025 Q3", "FY2025 Q4"] : ["2025-11-30", "2025-12-31"], series, generatedAt: "2026-12-06T00:00:00.000Z",
    } });
  });
  await page.route("**/api/equity/stock-data/templates", (route) => route.request().method() === "POST"
    ? route.fulfill({ json: { overwritten: false, template: route.request().postDataJSON() } })
    : route.continue());
  await page.goto("/equity/data", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "图表" }).filter({ visible: true }).click();
  const board = page.getByRole("region", { name: "股票图表工作区" });
  await board.getByRole("button", { name: "应用半导体四图模板" }).click();
  await expect(board.locator("canvas")).toHaveCount(4);
  if (mobile) {
    await page.getByRole("button", { name: "设置", exact: true }).click();
  }
  const panel = (mobile
    ? board.getByRole("dialog", { name: "图表配置面板" })
    : board.getByRole("complementary", { name: "图表配置面板" })
  ).filter({ visible: true });
  await panel.getByRole("button", { name: "股票", exact: true }).click();
  const amdRow = panel.getByRole("button", { name: /\bAMD\b/ });
  await amdRow.click();
  await expect(amdRow.locator("input[type=checkbox]")).not.toBeChecked();
  await panel.getByLabel("NVDA 的图表颜色").fill("#5353a0");
  await panel.getByRole("button", { name: "指标", exact: true }).click();
  await panel.getByLabel("目标图表").selectOption("0");
  await panel.getByRole("button", { name: "右轴", exact: true }).click();
  const [dual] = await Promise.all([
    page.waitForRequest((req) => req.url().endsWith("/stock-data/charts") && req.postDataJSON()?.chart.secondary?.indicatorId === "fs.grossMargin"),
    panel.getByRole("button", { name: /^毛利率/ }).click(),
  ]);
  expect(dual.postDataJSON().symbols).toEqual(["NVDA", "AVGO"]);
  await panel.getByRole("button", { name: "图形设置", exact: true }).click();
  await panel.getByRole("button", { name: "单图设置", exact: true }).click();
  await panel.getByRole("button", { name: "面积图", exact: true }).click();
  if (mobile) {
    await panel.getByRole("button", { name: "完成", exact: true }).click();
  }
  expect(await board.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);

  if (mobile) {
    await page.getByLabel("更多操作").click();
  }
  await page.getByRole("button", { name: "保存模板", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "保存模板" });
  await dialog.getByLabel("模板名称").fill("半导体四图验收");
  const [saved] = await Promise.all([
    page.waitForRequest((req) => req.url().endsWith("/stock-data/templates") && req.method() === "POST"),
    dialog.getByRole("button", { name: "保存", exact: true }).click(),
  ]);
  const request = saved.postDataJSON();
  expect(request.charts.symbols).toEqual(["NVDA", "AVGO"]);
  expect(request.charts.colors).toEqual({ NVDA: "#5353a0" });
  expect(request.charts.charts[0]).toMatchObject({
    frequency: "quarter", style: "area", primary: { indicatorId: "fs.revenue" }, secondary: { indicatorId: "fs.grossMargin" },
  });
});
