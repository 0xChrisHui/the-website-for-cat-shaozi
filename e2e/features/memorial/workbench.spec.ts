import { expect, test } from "../../support/fixture";
import { assertPage } from "../../support/assert-page";

type Page = Parameters<typeof assertPage>[0];

async function openCopy(page: Page) {
  const popup = page.waitForEvent("popup");
  await page.evaluate(() => { window.open(location.href); });
  return popup;
}

function contentTable(page: Page) {
  return page.getByRole("table", { name: "内容表格" });
}

function rowWithField(page: Page, field: string) {
  return contentTable(page).getByRole("row").filter({ has: page.getByLabel(field, { exact: true }) });
}

async function openPublicPhotos(page: Page, ticket: string) {
  await page.goto(ticket);
  await page.getByRole("link", { name: "照片", exact: true }).click();
  await expect(page).toHaveURL(/\/photos$/);
}

async function approve(page: Page) {
  await page.getByRole("button", { name: "审核通过" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("status") === "confirmed", { timeout: 20_000 });
  await expect(page.getByRole("status").filter({ hasText: "已确认审核。可在「已通过」查看" })).toBeVisible();
}

// The browser-only CI sandbox does not provision the database-backed sample workflow.
if (process.env.BASE_URL) {
  test.beforeEach(async ({ page }) => {
    await page.goto("/maintain/login");
    await page.getByRole("button", { name: "样本登录" }).click();
    await page.getByRole("button", { name: "准备审核样本" }).click();
    await expect(page.getByRole("button", { name: "审核通过" })).toBeVisible({ timeout: 15_000 });
  });

  test("approves the legacy sample, opens its record by keyboard, and revokes both media paths on withdrawal", async ({
    page, context, api, pageErrors, baseURL,
  }, info) => {
    const article = page.getByRole("article", { name: "合成授权照片" });
    const preview = article.getByRole("img", { name: "照片 1 私有预览" });
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    const privateMedia = (await preview.getAttribute("src"))!;
    const record = new URL(privateMedia, baseURL);
    const submission = record.pathname.replace(/\/display$/, "");
    const publicMedia = "/api/media/" + record.searchParams.get("item");
    expect((await api.get(publicMedia)).status()).toBe(404);

    const legacyDetail = (await page.getByRole("link", { name: "待审核 · 样本详情" }).getAttribute("href"))!;
    await page.goto(legacyDetail);
    const privateItem = await page.getByRole("group", { name: /合成私有照片/ }).locator('input[name="item"]').getAttribute("value");
    const privateId = privateItem?.split("/")[0];
    expect(privateId).toBeTruthy();
    await page.goto("/maintain");

    const stale = await openCopy(page);
    await expect(stale.getByRole("button", { name: "审核通过" })).toBeVisible();
    await approve(page);
    await approve(stale);
    await stale.close();

    await page.goto(submission);
    await expect(page).toHaveURL(/\/maintain\?.*entry=/);
    await page.getByRole("button", { name: "已通过" }).click();
    await page.getByRole("link", { name: "表格" }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("state") === "approved" && url.searchParams.get("view") === "table");
    const photo = rowWithField(page, "照片 1 标题");
    await expect(photo).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    const details = photo.getByRole("link", { name: "投稿详情" });
    await details.focus();
    await details.press("Enter");
    await expect(page).toHaveURL((url) => url.hash === "#submission-" + submission.split("/").pop());
    await expect(article).toBeInViewport();
    await expect(article.getByText("已审核 · 私有", { exact: true })).toBeVisible();
    await expect(article.getByText("合成日记的当前修订。", { exact: true })).toBeVisible();
    await expect(article.getByText("合成日记的历史修订。", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const publicSample = (await page.getByRole("link", { name: "打开公开样本" }).getAttribute("href"))!;
    const maintainer = (await context.cookies()).filter(({ name }) => name === "memorial_sample");
    await context.clearCookies({ name: "memorial_sample" });
    expect((await api.get(privateMedia)).status()).toBe(404);
    await openPublicPhotos(page, publicSample);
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
    await expect(page.getByRole("status").filter({ hasText: "投稿已撤下。" })).toBeVisible();
    await expect(article).toContainText("已撤下");
    await expect(contentTable(page).getByLabel("照片 1 标题")).not.toBeEditable();
    expect((await api.get(privateMedia)).status()).toBe(404);
    await context.clearCookies({ name: "memorial_sample" });
    await openPublicPhotos(page, publicSample);
    expect((await api.get(publicMedia)).status()).toBe(404);
    await expect(page.getByRole("img", { name: "合成授权照片" })).toHaveCount(0);
  });

  test("saves the whole submission, rejects a stale save, and publishes an undated photo", async ({
    page, context, api, pageErrors,
  }, info) => {
    await page.getByRole("button", { name: "待审核", exact: true }).click();
    await page.getByRole("link", { name: "表格" }).click();
    await expect(page).toHaveURL(/state=pending.*view=table/);
    const stale = await openCopy(page);
    const stalePhoto = rowWithField(stale, "照片 1 标题");
    await stalePhoto.getByLabel("照片 1 标题").fill("过期的标题");

    const photo = rowWithField(page, "照片 1 标题");
    const diary = rowWithField(page, "日记正文");
    await expect(contentTable(page).locator("tbody tr")).toHaveCount(1);
    await expect(photo.getByLabel("日记正文")).toBeVisible();
    const diaryEditor = diary.getByLabel("日记正文");
    await expect(diaryEditor).toHaveValue("合成日记的当前修订。");
    await diaryEditor.fill("整条投稿保存的正文");
    await photo.getByLabel("照片 1 日期").fill("");
    await photo.getByLabel("照片 1 标题").fill("无日期的合成照片");
    await photo.getByLabel("照片 1 图注").fill("保存后重新打开的图注");
    await photo.getByRole("button", { name: "保存待审" }).click();
    await expect(page.getByRole("status").filter({ hasText: "已保存待审" })).toBeVisible();
    await expect(page).toHaveURL(/state=pending.*view=table/);
    await expect(diaryEditor).toHaveValue("整条投稿保存的正文");

    await expect(stalePhoto.getByLabel("照片 1 标题")).toHaveValue("过期的标题");
    await stalePhoto.getByRole("button", { name: "保存待审" }).click();
    await expect(stale.getByRole("status").filter({ hasText: "操作未保存" })).toBeVisible();
    await stale.close();
    await page.reload();
    await expect(photo.getByLabel("照片 1 日期")).toHaveValue("");
    await expect(photo.getByLabel("照片 1 标题")).toHaveValue("无日期的合成照片");
    await expect(photo.getByLabel("照片 1 图注")).toHaveValue("保存后重新打开的图注");
    await expect(diaryEditor).toHaveValue("整条投稿保存的正文");
    await diaryEditor.fill("");
    await diary.getByRole("button", { name: "保存待审" }).click();
    await expect(page.getByRole("status").filter({ hasText: "已保存待审" })).toBeVisible();
    await page.reload();
    await expect(diaryEditor).toHaveValue("");

    await approve(page);
    await page.getByRole("button", { name: "已通过" }).click();
    await expect(photo.getByLabel("照片 1 标题")).toHaveValue("无日期的合成照片");
    await expect(diary.getByRole("button", { name: "保存修订" })).toBeVisible();
    await expect(page.getByRole("article", { name: "无日期的合成照片" }).getByRole("heading", { name: /合成日记/ })).toBeVisible();
    const publicSample = (await page.getByRole("link", { name: "打开公开样本" }).getAttribute("href"))!;
    await context.clearCookies({ name: "memorial_sample" });
    await openPublicPhotos(page, publicSample);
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

  test("keeps the approved photo public until the edited row is explicitly reapproved", async ({
    page, context, api, pageErrors,
  }, info) => {
    await approve(page);
    await page.getByRole("button", { name: "已通过" }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("state") === "approved" && url.searchParams.get("view") === "table");
    const photo = rowWithField(page, "照片 1 标题");
    const publicSample = (await page.getByRole("link", { name: "打开公开样本" }).getAttribute("href"))!;
    const maintainer = (await context.cookies()).filter(({ name }) => name === "memorial_sample");
    const originalSize = await page.getByRole("article", { name: "合成授权照片" }).getByRole("img", { name: "照片 1 私有预览" }).evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    expect(originalSize).not.toEqual([31, 17]);
    await photo.getByLabel("照片 1 替换图片").setInputFiles({
      name: "synthetic-replacement.webp", mimeType: "image/webp",
      buffer: Buffer.from("UklGRh4AAABXRUJQVlA4TBEAAAAvHgAEAAdQtAL1qf+BiOh/AAA=", "base64"),
    });
    await expect(photo.getByRole("status")).toContainText("替换图已准备");
    const staged = photo.getByRole("img", { name: "照片 1 私有预览" });
    await expect.poll(() => staged.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([31, 17]);
    await photo.getByLabel("照片 1 标题").fill("重新审核后的照片");
    await photo.getByLabel("照片 1 图注").fill("修订后的合成图注");
    await photo.getByLabel("照片 1 日期").fill("2026-02-03");
    await photo.getByRole("button", { name: "保存修订" }).click();
    await expect(page.getByRole("status").filter({ hasText: "已保存修订" })).toBeVisible();

    await context.clearCookies({ name: "memorial_sample" });
    await openPublicPhotos(page, publicSample);
    const original = page.getByRole("img", { name: "合成授权照片" });
    await expect(original).toBeVisible();
    await expect.poll(() => original.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual(originalSize);
    await expect(page.locator("time")).toHaveText("2026-01-02");
    await expect(page.getByText("修订后的合成图注")).toHaveCount(0);
    await expect(page.getByRole("img", { name: "重新审核后的照片" })).toHaveCount(0);
    const media = (await original.getAttribute("src"))!;
    expect((await api.get(media)).status()).toBe(200);

    await context.clearCookies({ name: "memorial_public_sample" });
    await context.addCookies(maintainer);
    await page.goto("/maintain?state=pending&view=table");
    await expect(photo.getByLabel("照片 1 标题")).toHaveValue("重新审核后的照片");
    await approve(page);
    await context.clearCookies({ name: "memorial_sample" });
    await openPublicPhotos(page, publicSample);
    const revised = page.getByRole("img", { name: "重新审核后的照片" });
    await expect(revised).toBeVisible();
    await expect.poll(() => revised.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([31, 17]);
    await expect(revised).toHaveAttribute("src", media);
    await expect(page.locator("time")).toHaveText("2026-02-03");
    await expect(page.getByText("修订后的合成图注")).toBeVisible();
    await expect(page.getByRole("img", { name: "合成授权照片" })).toHaveCount(0);
    await assertPage(page, pageErrors, info);
  });

  test("approves unsaved photo and diary fields together from the submission row", async ({
    page, context, pageErrors,
  }, info) => {
    await expect(page.getByRole("link", { name: "表格" })).toHaveAttribute("aria-current", "page");
    const row = rowWithField(page, "照片 1 标题");
    await expect(contentTable(page).locator("tbody tr")).toHaveCount(1);
    await row.getByLabel("照片 1 日期").fill("2026-03-04");
    await row.getByLabel("照片 1 标题").fill("直接批准的合成照片");
    await row.getByLabel("照片 1 图注").fill("填写后直接批准的图注");
    await row.getByLabel("照片 1 标签").fill("吃饭，睡觉");
    await row.getByLabel("日记正文").fill("同一封投稿的新日记正文。");
    await expect(row.getByRole("button", { name: "审核通过" })).toHaveCount(1);
    await approve(page);
    await page.getByRole("button", { name: "已通过" }).click();
    await expect(row.getByLabel("照片 1 标签")).toHaveValue(/吃饭.*睡觉/);
    await expect(row.getByLabel("日记正文")).toHaveValue("同一封投稿的新日记正文。");
    await assertPage(page, pageErrors, info);

    const publicSample = (await page.getByRole("link", { name: "打开公开样本" }).getAttribute("href"))!;
    await context.clearCookies({ name: "memorial_sample" });
    await page.goto(publicSample);
    await expect(page.getByText("同一封投稿的新日记正文。")).toBeVisible();
    await page.getByRole("link", { name: "照片", exact: true }).click();
    await expect(page).toHaveURL(/\/photos$/);
    await expect(page.getByRole("img", { name: "直接批准的合成照片" })).toBeVisible();
    await expect(page.getByText("填写后直接批准的图注")).toBeVisible();
    await expect(page.locator("time")).toHaveText("2026-03-04");
  });


  test("shows the same submission in the configurable table, album and date views", async ({ page }) => {
    const table = contentTable(page);
    await expect(page.getByRole("link", { name: "表格" })).toHaveAttribute("aria-current", "page");
    const row = rowWithField(page, "照片 1 标题");
    const details = (await row.getByRole("link", { name: "投稿详情" }).getAttribute("href"))!;
    const heading = table.getByRole("columnheader").filter({ has: page.getByRole("button", { name: "按标题排序当前页" }) });
    await heading.getByRole("button").click();
    await expect(heading).toHaveAttribute("aria-sort", /ascending|descending/);
    await page.getByText("显示列", { exact: true }).click();
    const captionColumn = page.getByRole("button", { name: "图注", exact: true });
    await captionColumn.click();
    await expect(row.getByLabel("照片 1 图注")).toHaveCount(0);
    await captionColumn.click();
    await expect(row.getByLabel("照片 1 图注")).toBeVisible();

    for (const [name, view] of [["画册", "album"], ["日期", "date"]]) {
      await page.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL((url) => url.searchParams.get("view") === view);
      const card = page.getByRole("article").filter({ has: page.getByLabel("照片 1 标题") });
      await expect(card.getByLabel("照片 1 标题")).toHaveValue("合成授权照片");
      await expect(card.getByLabel("日记正文")).toHaveValue("合成日记的当前修订。");
      await expect(card.getByRole("link", { name: "投稿详情" })).toHaveAttribute("href", details);
    }
    await expect(page.getByRole("heading", { name: "2026-01-02" })).toBeVisible();
  });
}
