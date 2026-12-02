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
    if (/Failed to load resource|net::ERR_|hydration/i.test(text)) return;
    errors.push(text);
  });
  return errors;
}

test.describe("L3 pricing and order flow", () => {
  test("anonymous visitor sees offers and is prompted to log in before ordering", async ({ page }) => {
    const errors = await collectPageErrors(page);

    await page.goto("/pricing", { waitUntil: "domcontentloaded" });
    const monthBtn = page.getByRole("button", { name: "选择月付会员" });
    await expect(monthBtn).toBeVisible();
    await expect(page.getByRole("button", { name: "选择年付会员" })).toBeVisible();

    await monthBtn.click();
    await expect(page.getByText("请先登录后再下单")).toBeVisible();

    const baseUrl = new URL(page.url()).origin;
    const unauthPost = await page.request.post("/api/billing/orders", {
      headers: { Origin: baseUrl },
      data: { productType: "pro_month" },
    });
    expect(unauthPost.status()).toBe(401);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("authenticated user can create a pending membership order and see it in My Orders", async ({
    page,
  }, testInfo) => {
    const errors = await collectPageErrors(page);

    await page.goto("/auth", { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "登录" }).click();
    await page.getByPlaceholder("用户名 / 手机号 / 邮箱").fill(SMOKE_USER);
    await page.getByPlaceholder("请输入密码").fill(SMOKE_PASS);
    await Promise.all([
      page.waitForURL((url) => url.pathname === "/", { timeout: 20_000 }),
      page.locator("form").getByRole("button", { name: "登录", exact: true }).click(),
    ]);

    await page.goto("/pricing", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("当前已具备 Pro 能力")).toBeVisible();

    const monthBtn = page.getByRole("button", { name: "选择月付会员" });
    await expect(monthBtn).toBeEnabled();

    const [createRes] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/api/billing/orders") && res.request().method() === "POST",
      ),
      monthBtn.click(),
    ]);
    expect(createRes.status()).toBe(201);
    const created = (await createRes.json()) as {
      order?: { orderNo?: string; status?: string; productType?: string };
    };
    const orderNo = created.order?.orderNo ?? "";
    expect(orderNo).toMatch(/^FN-[0-9A-F]{16}$/);
    expect(created.order?.status).toBe("pending");
    expect(created.order?.productType).toBe("pro_month");

    await expect(page.getByRole("heading", { name: "付款指引" })).toBeVisible();
    await expect(page.getByText(orderNo).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "我的订单" })).toBeVisible();
    await expect(page.locator("li", { hasText: orderNo }).first()).toBeVisible();

    if (testInfo.project.name === "mobile-chrome") {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
    }

    expect(errors, errors.join("\n")).toEqual([]);
  });
});
