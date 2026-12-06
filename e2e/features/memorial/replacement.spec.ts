import sharp from "sharp";
import { expect, test } from "../../support/fixture";

// Requires the isolated database-backed sample login and storage.
if (process.env.BASE_URL) {
  test("新稿替换图仅在首次审核后公开，撤下同时关闭公开与私有预览", async ({ page, api, context, baseURL }) => {
    await page.goto("/maintain/login");
    await page.getByRole("button", { name: "样本登录" }).click();
    await page.getByRole("button", { name: "准备审核样本" }).click();
    const table = page.getByRole("table", { name: "内容表格" });
    const row = table.getByRole("row", { name: "合成授权照片" });
    const photo = row.getByRole("img", { name: "照片 1 私有预览" });
    const canonicalPreview = new URL((await photo.getAttribute("src"))!, baseURL);
    const publicMedia = "/api/media/" + canonicalPreview.searchParams.get("item");
    const bytes = await sharp({ create: { width: 23, height: 19, channels: 3, background: "#809670" } }).png().toBuffer();
    await row.getByLabel("照片 1 替换图片").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: bytes });
    await expect(row.getByRole("status")).toContainText("替换图已准备", { timeout: 30_000 });
    await expect.poll(() => photo.evaluate((node: HTMLImageElement) => node.naturalWidth), { timeout: 20_000 }).toBe(23);
    const preview = (await photo.getAttribute("src"))!;
    expect(preview).toContain("/replacement?");
    expect((await api.get(preview)).status()).toBe(200);
    const maintainer = (await context.cookies()).filter((cookie) => cookie.name === "memorial_sample");
    const { url } = await (await api.post("/api/debug/samples/public")).json() as { url: string };
    await context.clearCookies({ name: "memorial_sample" });
    expect((await api.get(url)).status()).toBe(303);
    expect((await api.get(preview)).status()).toBe(404);
    expect((await api.get(publicMedia)).status()).toBe(404);
    await context.clearCookies({ name: "memorial_public_sample" });
    await context.addCookies(maintainer);

    await row.getByRole("button", { name: "审核通过" }).click();
    await expect(page).toHaveURL((link) => link.searchParams.get("status") === "confirmed", { timeout: 20_000 });
    await context.clearCookies({ name: "memorial_sample" });
    await page.goto(url);
    await page.getByRole("link", { name: "照片", exact: true }).click();
    await expect(page).toHaveURL(/\/photos$/);
    const published = page.getByRole("img", { name: "合成授权照片" });
    await expect.poll(() => published.evaluate((node: HTMLImageElement) => [node.naturalWidth, node.naturalHeight]),
      { timeout: 20_000 }).toEqual([23, 19]);
    expect((await api.get(preview)).status()).toBe(404);

    await context.clearCookies({ name: "memorial_public_sample" });
    await context.addCookies(maintainer);
    await page.goto("/maintain?state=approved&view=table");
    await page.getByRole("button", { name: "撤下", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "投稿已撤下。" })).toBeVisible();
    expect((await api.get(preview)).status()).toBe(404);
    await context.clearCookies({ name: "memorial_sample" });
    await api.get(url);
    expect((await api.get(publicMedia)).status()).toBe(404);
  });
}
