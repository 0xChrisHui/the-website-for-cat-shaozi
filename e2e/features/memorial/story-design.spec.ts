import { expect, test } from "../../support/fixture";
import { assertPage } from "../../support/assert-page";
import { buildEngineData } from "../../../src/features/public/story/engine-data";
import { engineTemplate, renderEngineDocument } from "../../../src/features/public/story/engine-document";
import { buildStoryData } from "../../../src/features/public/story/model";
import { renderStoryDocument } from "../../../src/features/public/story/document";

// The designed scrolling story on the diagnostic page: invented chapters, public sample photos.
const position = (page: Parameters<typeof assertPage>[0]) => page.locator(".position output").first();

test("滚动故事页：封面、章节、翻页、目录和相册都在，且没有脚本错误", async ({ page, pageErrors }, info) => {
  await page.goto("/story-preview");
  await expect(page.getByRole("heading", { level: 1, name: "勺子的故事" })).toBeVisible();
  await expect(page.getByRole("link", { name: "首页", exact: true })).toHaveText("勺子");
  await expect(page.locator(".reading-date").first()).toHaveText("2026.12.09 至 2026.12.11");
  await expect(page.locator('a[href="/maintain"], a[href="/timeline"]')).toHaveCount(0);

  await page.getByRole("button", { name: "开始翻阅" }).or(page.getByRole("link", { name: "开始翻阅" })).first().click();
  await expect(position(page)).toContainText("1 / 3");
  // A chapter turns with an animation. Each step waits for the marker before the next click.
  await page.getByRole("button", { name: "下一篇" }).first().click();
  await expect(position(page)).toContainText("2 / 3");
  await page.getByRole("button", { name: "下一篇" }).first().click();
  await expect(position(page)).toContainText("3 / 3");
  await page.getByRole("button", { name: "上一篇" }).first().click();
  await expect(position(page)).toContainText("2 / 3");
  await assertPage(page, pageErrors, info);

  await page.getByRole("link", { name: "相册" }).first().click();
  await expect(page.getByRole("heading", { name: "勺子的相册" })).toBeVisible();
  await expect(page.getByText("3 张照片")).toBeVisible();
  await assertPage(page, pageErrors, info);
  await page.getByRole("link", { name: "回到故事" }).or(page.getByRole("button", { name: "回到故事" })).first().click();
  // Back in the story view. Where the engine puts the reader is its own business.
  await expect(position(page)).toContainText("/ 3");
});

test("三种不同比例的照片都完整显示在引擎的取景里", async ({ page }) => {
  await page.goto("/story-preview");
  await expect(page.getByRole("heading", { level: 1, name: "勺子的故事" })).toBeVisible();
  const sizes = await page.evaluate(async () => {
    const out: number[][] = [];
    for (const id of ["a", "b", "c"]) {
      const image = new Image();
      image.src = `/story-preview/photo/${id}/frame`;
      await image.decode();
      out.push([image.naturalWidth, image.naturalHeight]);
    }
    return out;
  });
  expect(sizes).toEqual([[760, 504], [760, 504], [760, 504]]);
});

test("演示页只给预览用，未知的样片返回 404", async ({ api }) => {
  expect((await api.get("/story-preview/photo/zzz/frame")).status()).toBe(404);
});

test("仅相册投稿可在相册翻阅，故事仍只显示普通投稿", async ({ page, pageErrors }) => {
  const ordinary = {
    itemId: "a", currentVersionId: "a", kind: "photo" as const, localDate: "2026-12-09",
    sortOrder: 0, publicMediaRef: "/story-preview/photo/a", title: "故事样片",
  };
  const album = {
    ...ordinary, itemId: "b", currentVersionId: "b", publicMediaRef: "/story-preview/photo/b",
    title: "相册样片", localDate: "2026-12-10", albumOnly: true, submissionId: "album",
  };
  const diary = {
    itemId: "d", currentVersionId: "d", kind: "diary" as const, localDate: album.localDate, sortOrder: 1,
    title: "相册日记", diaryText: "这段日记跟着相册照片一起展示。", albumOnly: true, submissionId: album.submissionId,
  };
  const options = { altFallback: "样片" };
  const story = buildStoryData([ordinary, album, diary], options);
  const engine = buildEngineData(story)!;
  const html = renderEngineDocument(await engineTemplate(), engine, story);
  await page.goto("/story-preview/photo/zzz/frame");
  await page.setContent(html);
  await expect(page.locator(".opening-cover")).toHaveAttribute("src", "/story-preview/photo/a/frame");
  await page.getByRole("button", { name: "开始翻阅" }).or(page.getByRole("link", { name: "开始翻阅" })).first().click();
  await expect(position(page)).toContainText("1 / 1");
  await expect(page.getByText(diary.diaryText)).toBeHidden();
  await page.getByRole("link", { name: "相册" }).first().click();
  await expect(page.getByText("2 张照片")).toBeVisible();
  await page.getByRole("link", { name: /相册样片/ }).click();
  await expect(page.getByRole("heading", { name: "相册样片" })).toBeVisible();
  await expect(page.locator(".album-img")).toHaveJSProperty("naturalWidth", 760);
  await expect(page.getByRole("heading", { name: "日记 · 相册日记" })).toBeVisible();
  await expect(page.getByText(diary.diaryText)).toBeVisible();

  await page.goto("/story-preview/photo/yyy/frame");
  await page.setContent(renderStoryDocument(buildStoryData([album, diary], options)));
  await expect(page.getByRole("heading", { name: "故事整理中" })).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "相册" }).click();
  await page.getByRole("button", { name: "相册样片" }).click();
  await expect(page.getByRole("dialog").getByText(diary.diaryText)).toBeVisible();
  expect(pageErrors).toEqual([]);
});
