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
