import { expect, test } from "../../support/fixture";
import { assertPage } from "../../support/assert-page";

// The browser-only CI sandbox does not provision the database-backed sample workflow.
if (process.env.BASE_URL) {
  test.beforeEach(async ({ page }) => {
    await page.goto("/maintain/login");
    await page.getByRole("button", { name: "样本登录" }).click();
    await page.getByRole("button", { name: "准备审核样本" }).click();
    await expect(page.getByRole("button", { name: "审核通过" })).toBeVisible({ timeout: 15_000 });
  });

  test("workbench directly approves the legacy sample and revokes both media paths on withdrawal", async ({
    page, context, api, pageErrors, baseURL,
  }, info) => {
    const preview = page.getByRole("img", { name: "照片 1 私有预览" });
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    const privateMedia = (await preview.getAttribute("src"))!;
    const record = new URL(privateMedia, baseURL);
    const submission = record.pathname.replace(/\/display$/, "");
    const item = record.searchParams.get("item");
    const publicMedia = "/api/media/" + item;
    expect((await api.get(publicMedia)).status()).toBe(404);

    const legacyDetail = (await page.getByRole("link", { name: "待审核 · 样本详情" }).getAttribute("href"))!;
    await page.goto(legacyDetail);
    const privateItem = await page.getByRole("group", { name: /合成私有照片/ }).locator('input[name="item"]').getAttribute("value");
    const privateId = privateItem?.split("/")[0];
    expect(privateId).toBeTruthy();
    await page.goto("/maintain");

    const other = page.waitForEvent("popup");
    await page.evaluate(() => { window.open(location.href); });
    const stale = await other;
    await stale.waitForLoadState("load");
    await expect(stale.getByRole("button", { name: "审核通过" })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "审核通过" }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("status") === "confirmed", { timeout: 20_000 });
    await expect(page.getByRole("status")).toContainText("已确认审核");
    await stale.getByRole("button", { name: "审核通过" }).click();
    await expect(stale).toHaveURL((url) => url.searchParams.get("status") === "confirmed", { timeout: 20_000 });
    await expect(stale.getByRole("status")).toContainText("已确认审核");
    await stale.close();

    await page.goto(submission);
    await expect(page).toHaveURL(/\/maintain\?.*entry=/);
    await page.getByRole("button", { name: "已通过" }).click();
    await page.getByRole("link", { name: "表格" }).click();
    await expect(page).toHaveURL(/state=approved.*view=table/);
    await expect(page.getByRole("row", { name: /合成授权照片/ })).toHaveCount(1);
    const trigger = page.getByRole("button", { name: "打开记录" });
    await expect(trigger).toBeEnabled();
    await trigger.focus();
    await trigger.press("Enter");
    const panel = page.getByRole("dialog");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("已审核 · 私有")).toBeVisible();
    await expect(panel.getByText("合成日记的当前修订。")).toBeVisible();
    await expect(panel.getByText("合成日记的历史修订。")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    const publicSample = (await page.getByRole("link", { name: "打开公开样本" }).getAttribute("href"))!;
    const maintainer = await context.cookies();
    await context.clearCookies({ name: "memorial_sample" });
    expect((await api.get(privateMedia)).status()).toBe(404);
    await page.goto(publicSample);
    await page.getByRole("link", { name: "照片", exact: true }).click();
    await expect(page).toHaveURL(/\/photos$/);
    await expect(page.getByRole("img", { name: "合成授权照片" })).toBeVisible();
    await expect(page.locator("time")).toHaveText("2026-01-02");
    await expect(page.getByText("合成私有照片")).toHaveCount(0);
    expect((await api.get(publicMedia)).status()).toBe(200);
    expect((await api.get("/api/media/" + privateId)).status()).toBe(404);
    await assertPage(page, pageErrors, info);

    await context.clearCookies({ name: "memorial_public_sample" });
    await context.addCookies(maintainer);
    await page.goto("/maintain?state=approved&view=table");
    await page.getByRole("button", { name: "撤下", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("投稿已撤下。");
    await expect(page.getByRole("row", { name: /合成授权照片.*已撤下/ })).toBeVisible();
    expect((await api.get(privateMedia)).status()).toBe(404);
    await context.clearCookies({ name: "memorial_sample" });
    await page.goto(publicSample);
    expect((await api.get(publicMedia)).status()).toBe(404);
    await page.getByRole("link", { name: "照片", exact: true }).click();
    await expect(page).toHaveURL(/\/photos$/);
    await expect(page.getByRole("img", { name: "合成授权照片" })).toHaveCount(0);
  });

  test("saves a date clear and copy edits, rejects competing forms, and loads the undated photo", async ({
    page, context, api, pageErrors,
  }, info) => {
    await page.getByRole("button", { name: "待审核", exact: true }).click();
    await page.getByRole("link", { name: "表格" }).click();
    await expect(page).toHaveURL(/state=pending.*view=table/);
    const popup = page.waitForEvent("popup");
    await page.evaluate(() => { window.open(location.href); });
    const stale = await popup;
    await stale.waitForLoadState("domcontentloaded");
    await stale.getByRole("button", { name: "打开记录" }).click();
    const oldPanel = stale.getByRole("dialog");
    await oldPanel.getByLabel("照片 1 标题").fill("过期的标题");

    await page.getByRole("button", { name: "打开记录" }).click();
    const panel = page.getByRole("dialog");
    await panel.getByLabel("照片 1 日期").fill("");
    await panel.getByLabel("照片 1 标题").fill("无日期的合成照片");
    await panel.getByLabel("照片 1 图注").fill("保存后重新打开的图注");
    await panel.getByRole("button", { name: "保存待审" }).first().click();
    await expect(page.getByRole("status")).toContainText("已保存待审");
    await expect(page).toHaveURL(/state=pending.*view=table/);
    await oldPanel.getByRole("button", { name: "保存待审" }).first().click();
    await expect(stale.getByRole("status")).toContainText("操作未保存");
    await stale.close();

    await page.goto("/maintain?state=pending&view=table");
    await page.getByRole("button", { name: "打开记录" }).click();
    await expect(panel.getByLabel("照片 1 日期")).toHaveValue("");
    await expect(panel.getByLabel("照片 1 标题")).toHaveValue("无日期的合成照片");
    await expect(panel.getByLabel("照片 1 图注")).toHaveValue("保存后重新打开的图注");
    const diaryEditor = panel.getByLabel("日记正文");
    await expect(diaryEditor).toHaveValue("合成日记的当前修订。");
    await diaryEditor.fill("");
    await panel.locator("form").filter({ has: page.getByLabel("日记正文") }).getByRole("button", { name: "保存待审" }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("status") === "saved");
    await page.reload();
    await page.getByRole("button", { name: "打开记录" }).click();
    await expect(diaryEditor).toHaveValue("");

    await panel.getByRole("button", { name: "审核通过" }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("status") === "confirmed", { timeout: 20_000 });
    await expect(panel).not.toBeVisible();
    await expect(page.getByRole("status")).toContainText("已确认审核");
    await page.getByRole("button", { name: "已通过" }).click();
    await expect(page.getByRole("row", { name: /无日期的合成照片.*已通过/ })).toBeVisible();
    await page.getByRole("button", { name: "打开记录" }).click();
    await expect(panel.getByRole("heading", { name: /合成日记/ })).toBeVisible();
    await expect(panel.getByLabel("日记正文")).toHaveCount(0);
    await page.keyboard.press("Escape");
    const publicSample = (await page.getByRole("link", { name: "打开公开样本" }).getAttribute("href"))!;
    await context.clearCookies({ name: "memorial_sample" });
    await page.goto(publicSample);
    await page.getByRole("link", { name: "照片", exact: true }).click();
    await expect(page).toHaveURL(/\/photos$/);
    const image = page.getByRole("img", { name: "无日期的合成照片" });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    expect((await api.get((await image.getAttribute("src"))!)).status()).toBe(200);
    await expect(page.locator("time")).toHaveCount(0);
    await expect(page.getByText("保存后重新打开的图注")).toBeVisible();
    await page.getByRole("link", { name: "无日期的合成照片" }).click();
    await expect(page.getByRole("heading", { name: "无日期的合成照片" })).toBeVisible();
    await assertPage(page, pageErrors, info);
  });
}
