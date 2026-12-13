import { expect, test } from "../../support/fixture";
import { assertPage } from "../../support/assert-page";
import { renderStoryDocument } from "../../../src/features/public/story/document";
import { buildStoryData, type StoryItem } from "../../../src/features/public/story/model";

// Plain coloured pictures as data URLs keep the page independent of any network or database.
const palette: Record<string, string> = { "sleep.webp": "#8a7a62", "nap.webp": "#b9a58c", "rest.webp": "#7d8f94" };
const dataUrl = (name: string) =>
  "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="${palette[name] ?? "#999"}"/></svg>`,
  );

const photo = (id: string, submissionId: string, name: string, over: Partial<StoryItem> = {}): StoryItem => ({
  itemId: `p-${id}`, currentVersionId: `pv-${id}`, kind: "photo", localDate: null, sortOrder: 1, submissionId,
  publicMediaRef: dataUrl(name), ...over,
});
const diary = (id: string, submissionId: string, text: string, over: Partial<StoryItem> = {}): StoryItem => ({
  itemId: `d-${id}`, currentVersionId: `dv-${id}`, kind: "diary", localDate: null, sortOrder: 0, submissionId, diaryText: text, ...over,
});

const items: StoryItem[] = [
  diary("1", "a", "团子\n12月10日 团子在床上找到王座", { localDate: "2026-12-10" }),
  photo("1", "a", "sleep.webp", { localDate: "2026-12-10", title: "床上的王座" }),
  diary("2", "b", "团子\n12月8日 团子把我的枕头占满了。我只好睡在床边。\n\n早上起来它已经端坐在枕头中央。", { localDate: "2026-12-08", title: "枕头被占了" }),
  photo("2", "b", "nap.webp", { localDate: "2026-12-08", title: "枕头被占了" }),
  diary("3", "c", "团子\n12月5日 午后晒太阳", { localDate: "2026-12-05" }),
  photo("3", "c", "rest.webp", { localDate: "2026-12-05", title: "午后晒太阳" }),
];
const options = { altFallback: "猫的照片", catNames: ["团子"] };

test("故事、相册和大图：导航、键盘和无障碍", async ({ page, pageErrors }, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setContent(renderStoryDocument(buildStoryData(items, options)));

  await expect(page.getByRole("heading", { level: 1, name: "勺子的故事" })).toBeVisible();
  await expect(page.getByRole("link", { name: "首页", exact: true })).toHaveText("勺子");
  await expect(page.locator('a[href="/maintain"], a[href="/timeline"]')).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByRole("heading", { level: 2, name: "枕头被占了" })).toBeVisible();
  await expect(page.getByText("2026年12月10日")).toBeVisible();
  // The cat-name line and the date prefix are not shown as diary text.
  await expect(page.getByText("团子在床上找到王座")).toBeVisible();
  await expect(page.getByText("12月10日 团子")).toHaveCount(0);
  for (const image of await page.getByRole("article").getByRole("img").all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
  }
  await assertPage(page, pageErrors, info);

  await page.getByRole("link", { name: "相册", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "勺子的相册" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "勺子的故事" })).toBeHidden();
  await expect(page.getByRole("link", { name: "相册", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveTitle("勺子的相册");
  await assertPage(page, pageErrors, info);

  await page.locator(".tile").first().click();
  const viewer = page.getByRole("dialog");
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("img")).toHaveAttribute("alt", "床上的王座");
  await viewer.getByRole("button", { name: "下一张" }).click();
  await expect(viewer.getByRole("img")).toHaveAttribute("alt", "枕头被占了");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByRole("img")).toHaveAttribute("alt", "床上的王座");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  await page.getByRole("link", { name: "故事", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "勺子的故事" })).toBeVisible();
  await expect(page).toHaveTitle("勺子的故事");
});

test("没有内容时是安静的空状态，且没有布丁", async ({ page, pageErrors }, info) => {
  await page.setContent(renderStoryDocument(buildStoryData([], options)));
  await expect(page.getByRole("heading", { level: 1, name: "勺子的故事" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "故事整理中" })).toBeVisible();
  await expect(page.getByText("布丁")).toHaveCount(0);
  await assertPage(page, pageErrors, info);

  await page.getByRole("link", { name: "相册", exact: true }).click();
  await expect(page.getByText("暂无公开照片。")).toBeVisible();
  await assertPage(page, pageErrors, info);
});

test("只有照片或只有日记也能成章", async ({ page, pageErrors }, info) => {
  await page.setContent(renderStoryDocument(buildStoryData([
    photo("9", "x", "rest.webp"),
    diary("9", "y", "今天很安静", { localDate: "2026-12-11" }),
  ], options)));
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.getByText("今天很安静")).toBeVisible();
  await assertPage(page, pageErrors, info);
});

test("旧的故事纹理地址已经关闭", async ({ api }) => {
  for (const path of ["/story-texture/photo-08-smooth.webp", "/story-texture/01-base.webp", "/story-texture/anything"]) {
    expect((await api.get(path)).status()).toBe(404);
  }
});
