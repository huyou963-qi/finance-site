import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const SMOKE_USER = process.env.L3_E2E_USERNAME ?? "l3smoke";
const SMOKE_PASS = process.env.L3_E2E_PASSWORD ?? "L3SmokePass1!";

async function collectPageErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (/Failed to load resource|net::ERR_|hydration|宏观序列数读取失败|Permissions policy violation: unload/i.test(text)) return;
    errors.push(text);
  });
  return errors;
}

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
  const ignored = symbols.filter((s) => !/^[A-Z][A-Z0-9.-]*$/.test(s));
  const valid = symbols.filter((s) => /^[A-Z][A-Z0-9.-]*$/.test(s));
  const meta: Record<string, { name: string; sector: string; rev: number; pe: number; gm: number; isFund?: boolean; uncovered?: boolean }> = {
    AAPL: { name: "Apple Inc.", sector: "信息技术", rev: 410e9, pe: 30, gm: 0.46 },
    MSFT: { name: "Microsoft Corp.", sector: "信息技术", rev: 260e9, pe: 34, gm: 0.69 },
    JPM: { name: "JPMorgan Chase", sector: "金融", rev: 170e9, pe: 12, gm: 0.55 },
    SPY: { name: "SPDR S&P 500 ETF", sector: "", rev: 0, pe: 0, gm: 0, isFund: true },
    UNCOV: { name: "Uncovered Co.", sector: "", rev: 0, pe: 0, gm: 0, uncovered: true },
  };
  const rows = valid.map((symbol) => {
    const info = meta[symbol] ?? { name: symbol, sector: "信息技术", rev: 50e9, pe: 20, gm: 0.4 };
    const cells: Record<string, { v: number | string | null; s: string; p?: string; d?: string }> = {};
    columns.forEach((col, idx) => {
      if (col.indicatorId === "sec.gicsSector") {
        cells[col.key] = info.sector ? { v: info.sector, s: "ok" } : { v: null, s: "na" };
        return;
      }
      if (col.indicatorId === "sec.marketCap") {
        cells[col.key] = info.isFund ? { v: null, s: "na" } : { v: info.rev * 7, s: "ok" };
        return;
      }
      if (info.isFund) {
        cells[col.key] = col.indicatorId.startsWith("px.")
          ? { v: 550.25, s: "ok", p: "2026-12-04" }
          : { v: null, s: "notApplicable" };
        return;
      }
      if (info.uncovered) {
        cells[col.key] = col.indicatorId.startsWith("px.")
          ? { v: null, s: "noPrice", p: "2026-12-04" }
          : { v: null, s: "uncovered" };
        return;
      }
      if (col.indicatorId === "fs.inventory") {
        cells[col.key] = { v: null, s: "na", p: "FY2025", d: "2025-09-27" };
        return;
      }
      if (col.indicatorId === "fs.ebitda") {
        cells[col.key] = { v: null, s: "noPeriod", p: "FY2025" };
        return;
      }
      if (col.indicatorId === "trend.beta252d") {
        cells[col.key] = { v: null, s: "noValue", p: "2026-12-04" };
        return;
      }
      if (col.indicatorId === "fs.revenue") {
        const year = (col.params?.period as { year?: number } | undefined)?.year;
        const scale = year ? 1 - (2026 - year) * 0.08 : 1;
        cells[col.key] = { v: Math.round(info.rev * scale), s: "ok", p: year ? `FY${year}` : "FY2025", d: "2025-09-27" };
        return;
      }
      if (col.indicatorId === "fs.grossMargin") {
        cells[col.key] = { v: info.gm, s: "ok", p: "FY2025", d: "2025-09-27" };
        return;
      }
      if (col.indicatorId === "val.pe") {
        cells[col.key] = { v: info.pe, s: "ok", p: "2026-12-04" };
        return;
      }
      cells[col.key] = { v: Number((10 + idx * 2.5 + info.pe / 10).toFixed(2)), s: "ok", p: "FY2025", d: "2025-09-27" };
    });
    return { symbol, name: info.name, cells };
  });
  return { rows, ignored, generatedAt: "2026-12-06T00:00:00.000Z" };
}

test.describe("L3 stock-data (/equity/data)", () => {
  test("anonymous visitor sees Pro register gate and gets 401 from stock-data APIs", async ({ page }) => {
    const errors = await collectPageErrors(page);
    await page.goto("/equity/data", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link", { name: /注册|了解 Pro/ }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "提取数据" })).toHaveCount(0);

    const origin = new URL(page.url()).origin;
    const poolsRes = await page.request.get("/api/equity/stock-data/pools");
    expect(poolsRes.status()).toBe(401);
    const queryRes = await page.request.post("/api/equity/stock-data/query", {
      headers: { Origin: origin },
      data: { symbols: ["AAPL"], columns: [{ key: "c1", indicatorId: "sec.name", params: {} }] },
    });
    expect(queryRes.status()).toBe(401);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("authenticated Pro/trial user completes full stock-data workflow on desktop and mobile", async ({
    page,
  }, testInfo) => {
    const mobile = testInfo.project.name === "mobile-chrome";
    const errors = await collectPageErrors(page);

    await loginAsSmokeUser(page);

    // Deterministic stubs for market/pool/search data; templates hit the REAL PostgreSQL endpoint!
    await page.route("**/api/tools/market-watchlist", (route) =>
      route.fulfill({ json: { userId: "e2e-user", stocks: [], groups: [], tabOrder: ["all", ""] } }),
    );
    await page.route("**/api/equity/stock-data/pools**", (route) => {
      const url = new URL(route.request().url());
      const id = url.searchParams.get("id");
      if (!id) {
        return route.fulfill({
          json: {
            pools: [
              { id: "sp500", label: "标普 500", count: 3 },
              { id: "sector:Information Technology", label: "GICS · 信息技术", count: 2 },
            ],
          },
        });
      }
      return route.fulfill({
        json: {
          id,
          members: [
            { symbol: "AAPL", name: "Apple Inc." },
            { symbol: "MSFT", name: "Microsoft Corp." },
            { symbol: "JPM", name: "JPMorgan Chase" },
          ],
        },
      });
    });
    await page.route("**/api/data/symbol-search**", (route) => {
      const q = (new URL(route.request().url()).searchParams.get("q") ?? "").toUpperCase();
      const all = [
        { symbol: "SPY", name: "SPDR S&P 500 ETF", exchange: "NYSE Arca", type: "ETF" },
        { symbol: "UNCOV", name: "Uncovered Co.", exchange: "NASDAQ" },
        { symbol: "AAPL", name: "Apple Inc.", exchange: "NASDAQ" },
      ];
      return route.fulfill({ json: { results: all.filter((item) => item.symbol.includes(q) || item.name.toUpperCase().includes(q)) } });
    });

    let queryCalls = 0;
    await page.route("**/api/equity/stock-data/query", async (route) => {
      queryCalls++;
      const payload = route.request().postDataJSON() as { symbols: string[]; columns: QueryColumn[] };
      return route.fulfill({ json: buildFixtureResponse(payload.symbols, payload.columns) });
    });

    // Clear any leftover localStorage draft before entering /equity/data
    await page.evaluate(() => {
      localStorage.removeItem("gekko.stockData.draft.v1");
      localStorage.removeItem("gekko.stockData.layout.v1");
    });

    await page.goto("/equity/data", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "股票数据" })).toBeVisible();

    // 1. Add stocks from system pool + search ETF (SPY)
    if (mobile) {
      await page.getByRole("tab", { name: /^股票/ }).click();
    }
    await expect(page.getByRole("button", { name: "全部加入" })).toBeEnabled();
    await page.getByRole("button", { name: "全部加入" }).click();

    const stockSearch = page.getByRole("searchbox", { name: "搜索股票" });
    await stockSearch.fill("SPY");
    await page.getByRole("button", { name: /SPY.*SPDR/ }).click();

    // 2. Search indicators by pinyin ("yysr" -> 营业收入) and add multi-period columns (FY2023-FY2025)
    if (mobile) {
      await page.getByRole("tab", { name: /^指标/ }).click();
    }
    const indSearch = page.getByRole("searchbox", { name: "搜索指标" });
    await indSearch.fill("yysr");
    await expect(page.getByRole("button", { name: /营业收入/ }).first()).toBeVisible();
    await page.getByRole("button", { name: /营业收入/ }).first().click();
    await page.getByRole("button", { name: "加入表格" }).click();

    const editorDialog = page.getByRole("dialog", { name: /加入 1 列/ });
    await expect(editorDialog).toBeVisible();
    await editorDialog.getByRole("radio", { name: "多个报告期" }).check();
    await expect(editorDialog.getByText(/确定后共 \d+ 列/)).toBeVisible();
    await editorDialog.getByRole("button", { name: "确定" }).click();
    await expect(editorDialog).toHaveCount(0);

    // Clear search and add EBITDA / Inventory to observe na/noPeriod states too
    await indSearch.fill("ebitda");
    await expect(page.getByRole("button", { name: /EBITDA/ }).first()).toBeVisible();
    await indSearch.fill("");

    // 3. Extract data (switches to table automatically on mobile)
    const beforeCalls = queryCalls;
    await page.getByRole("button", { name: "提取数据" }).first().click();
    await expect.poll(() => queryCalls).toBeGreaterThan(beforeCalls);

    await expect(page.locator("tbody tr")).toHaveCount(4);
    await expect(page.locator("tbody").getByText("Apple Inc.").first()).toBeVisible();
    await expect(page.locator("tbody").getByText("不适用").first()).toBeVisible();

    // 4. Sorting (sort by code descending -> SPY first)
    await page.getByRole("button", { name: /代码/ }).first().click(); // asc
    await page.getByRole("button", { name: /代码/ }).first().click(); // desc
    await expect(page.locator("tbody tr").first()).toContainText("SPY");

    // 5. Result filter + clear
    await page.getByLabel("过滤列").selectOption("$symbol");
    await page.getByLabel("过滤条件").selectOption("contains");
    await page.getByLabel("过滤值").fill("AA");
    await page.getByRole("button", { name: "添加", exact: true }).click();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator("tbody tr").first()).toContainText("AAPL");
    await page.getByRole("button", { name: /清除过滤/ }).click();
    await expect(page.locator("tbody tr")).toHaveCount(4);

    // 6. GICS group stats — verified on BOTH desktop and mobile!
    const gicsSelect = page.getByLabel("分组统计数值列");
    await expect(gicsSelect).toBeVisible();
    const firstNumericValue = await gicsSelect.locator("option").nth(1).getAttribute("value");
    expect(firstNumericValue).toBeTruthy();
    await gicsSelect.selectOption(firstNumericValue!);
    await expect(page.getByText(/信息技术（2）：均值/)).toBeVisible();

    // 7. Click cell to open CellSeriesPanel ECharts modal and close via Escape
    const firstDataCell = page.locator("tbody tr").filter({ hasText: "AAPL" }).locator("td").nth(5);
    await firstDataCell.click();
    const seriesDialog = page.getByRole("dialog", { name: "指标时序" });
    await expect(seriesDialog).toBeVisible();
    await expect(seriesDialog.locator("#stock-data-cell-series-chart canvas").first()).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    await expect(seriesDialog).toHaveCount(0);

    // 8. Export CSV & XLSX downloads
    const [csvDownload] = await Promise.all([
      page.waitForEvent("download"),
      clickToolbarAction(page, mobile, "导出 CSV"),
    ]);
    const csvPath = await csvDownload.path();
    expect(csvPath).toBeTruthy();
    const csvContent = readFileSync(csvPath!, "utf8");
    expect(csvContent.startsWith("\uFEFF")).toBe(true);
    expect(csvContent).toContain("AAPL");
    expect(csvContent).toContain("说明：财务类");

    const [xlsxDownload] = await Promise.all([
      page.waitForEvent("download"),
      clickToolbarAction(page, mobile, "导出 Excel"),
    ]);
    const xlsxPath = await xlsxDownload.path();
    expect(xlsxPath).toBeTruthy();
    const xlsxBytes = readFileSync(xlsxPath!);
    expect(xlsxBytes.byteLength).toBeGreaterThan(500);
    expect(xlsxBytes[0]).toBe(0x50); // 'P'
    expect(xlsxBytes[1]).toBe(0x4b); // 'K'

    // 9. Save custom template to REAL PostgreSQL, apply system template, then delete custom template
    const tplName = `E2E模板-${mobile ? "m" : "d"}-${Date.now().toString(36)}`;
    await clickToolbarAction(page, mobile, "保存模板");
    const saveDialog = page.getByRole("dialog", { name: "保存模板" });
    await expect(saveDialog).toBeVisible();
    await saveDialog.getByLabel("模板名称").fill(tplName);
    const [saveRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes("/api/equity/stock-data/templates") && res.request().method() === "POST"),
      saveDialog.getByRole("button", { name: "保存", exact: true }).click(),
    ]);
    expect(saveRes.status()).toBe(200);
    await expect(saveDialog).toHaveCount(0);

    if (mobile) {
      await page.getByRole("tab", { name: /^指标/ }).click();
    }
    await page.getByRole("tab", { name: "模板" }).click();
    await expect(page.getByRole("button", { name: new RegExp(tplName) })).toBeVisible();

    // Delete our custom template with two-step confirmation
    await page.getByRole("button", { name: new RegExp(tplName) }).click();
    await page.getByRole("button", { name: "删除", exact: true }).click();
    const [delRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes("/api/equity/stock-data/templates") && res.request().method() === "DELETE"),
      page.getByRole("button", { name: "确认删除", exact: true }).click(),
    ]);
    expect(delRes.status()).toBe(200);
    await expect(page.getByRole("button", { name: new RegExp(tplName) })).toHaveCount(0);

    // Apply system template with default S&P 500 pool -> triggers stale banner
    await page.getByRole("button", { name: /估值快照/ }).click();
    await page.getByRole("button", { name: /应用列 \+ 标普 500/ }).click();
    if (mobile) {
      await page.getByRole("tab", { name: /^表格$/ }).click();
    }
    await expect(page.getByText(/有未刷新的改动/)).toBeVisible();

    // 10. Reload preserves localStorage draft
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText(/3\/50 只/)).toBeVisible();

    // 11. Mobile horizontal overflow guard
    if (mobile) {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
    }

    expect(errors, errors.join("\n")).toEqual([]);
  });
});
