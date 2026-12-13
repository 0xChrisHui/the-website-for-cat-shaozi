import { expect, test } from "../../support/fixture";
import { assertPage } from "../../support/assert-page";

// The page type of the shared fixture, without importing the browser package directly.
type Page = Parameters<typeof assertPage>[0];
import { renderStoryDocument } from "../../../src/features/public/story/document";
import { buildStoryData, type StoryItem } from "../../../src/features/public/story/model";
import { readMotionConfig, type MotionConfig } from "../../../src/features/public/story/motion-config";

// A picture with plenty of varied pixels, so any displacement shows up in a comparison.
const stripes = Array.from({ length: 40 }, (_, i) => `<rect x="${i * 16}" y="0" width="8" height="480" fill="hsl(${i * 9},60%,${30 + (i % 5) * 8}%)"/>`).join("");
const picture = "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#6b5e50"/>${stripes}<circle cx="256" cy="192" r="40" fill="#e8e0d0"/></svg>`,
);

const region = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]];
const configs: Record<string, MotionConfig> = {
  fur: readMotionConfig({
    version: 1, effect: "fur_stroke", region, anchor: [0.4, 0.4], hint: "顺着背毛轻抚",
    grain: [1, 0], max_shift_px: 12, settle_ms: 900, hover_ms: 600,
  })!,
  glass: readMotionConfig({
    version: 1, effect: "glass_bead_drag", region, anchor: [0.4, 0.4], hint: "拨一下雨珠",
    beads: [{ center: [0.4, 0.4], radii_px: [30, 30] }], sweep_px: [0, 30], travel_limit_px: 100, release_delay_ms: 100,
  })!,
  fabric: readMotionConfig({
    version: 1, effect: "fabric_pull", region, anchor: [0.4, 0.4], hint: "轻拉毛巾", max_pull_px: 110, strength: 1,
  })!,
};

function html(config: MotionConfig | null) {
  const items: StoryItem[] = [
    { itemId: "d1", currentVersionId: "dv1", kind: "diary", localDate: "2026-12-10", sortOrder: 0, submissionId: "a", diaryText: "今天很安静" },
    { itemId: "p1", currentVersionId: "pv1", kind: "photo", localDate: "2026-12-10", sortOrder: 1, submissionId: "a", publicMediaRef: picture, title: "窗边" },
  ];
  const motion = config ? new Map([["pv1", config]]) : undefined;
  return renderStoryDocument(buildStoryData(items, { altFallback: "猫的照片", motion }));
}

/** Compares the canvas with the original photo drawn the same way. */
async function compare(page: Page) {
  return page.evaluate((box) => {
    const figure = document.querySelector("figure.motion")!;
    const img = figure.querySelector("img")!;
    const canvas = figure.querySelector("canvas")!;
    const reference = document.createElement("canvas");
    reference.width = canvas.width;
    reference.height = canvas.height;
    const refContext = reference.getContext("2d")!;
    // Draw exactly as the page does: CSS pixels scaled by the device pixel ratio.
    const rect = img.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    refContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    refContext.drawImage(img, 0, 0, rect.width, rect.height);
    const a = refContext.getImageData(0, 0, reference.width, reference.height).data;
    const b = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0, insideChanged = 0, outsideChanged = 0;
    // A few pixels of margin: the soft edge of the clip is anti-aliased and must not count as drift.
    const margin = 4;
    const [left, top, right, bottom] = box as [number, number, number, number];
    const [x0, y0, x1, y1] = [left * canvas.width - margin, top * canvas.height - margin, right * canvas.width + margin, bottom * canvas.height + margin];
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const i = (y * canvas.width + x) * 4;
        if (b[i + 3] === 0) continue;
        painted += 1;
        const changed = Math.abs((a[i] ?? 0) - (b[i] ?? 0)) + Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)) + Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0)) > 24;
        if (!changed) continue;
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) insideChanged += 1;
        else outsideChanged += 1;
      }
    }
    return { painted, insideChanged, outsideChanged, total: canvas.width * canvas.height };
  }, [0.2, 0.2, 0.6, 0.6]);
}

async function ready(page: Page, config: MotionConfig | null) {
  await page.setContent(html(config));
  await page.locator("article figure img").evaluate((node: HTMLImageElement) => node.decode());
  if (config) await expect(page.locator(".stage")).toHaveAttribute("data-ready", "");
}

async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(from.x + (by.x * step) / 10, from.y + (by.y * step) / 10);
  await page.waitForTimeout(120);
}

for (const [name, config] of Object.entries(configs)) {
  test(`${name}: 静止是原照，拖动只改变作用区，松手后复位`, async ({ page, pageErrors }, info) => {
    await ready(page, config);
    const stage = page.locator(".stage");
    await stage.scrollIntoViewIfNeeded();
    expect((await compare(page)).painted).toBe(0);

    const hotspot = page.getByRole("button", { name: config.hint });
    const box = (await hotspot.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    await drag(page, start, { x: name === "fur" ? 90 : 20, y: name === "fur" ? 0 : 90 });
    await expect(stage).toHaveAttribute("data-active", "");
    const moving = await compare(page);
    expect(moving.painted).toBeGreaterThan(0);
    expect(moving.insideChanged).toBeGreaterThan(50);
    // Everything outside the action area stays the original photo. The glass trail may leave the box a little.
    expect(moving.outsideChanged / moving.total).toBeLessThan(name === "glass" ? 0.04 : 0.001);

    await page.mouse.up();
    await expect.poll(async () => (await compare(page)).painted, { timeout: 5000 }).toBe(0);
    await expect(stage).not.toHaveAttribute("data-active", "");
    await assertPage(page, pageErrors, info);
  });

  test(`${name}: 键盘和轻点触发一次演示并复位`, async ({ page }) => {
    await ready(page, config);
    const hotspot = page.getByRole("button", { name: config.hint });
    await hotspot.focus();
    await expect(page.locator(".hotspot .hint")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await compare(page)).painted, { timeout: 3000 }).toBeGreaterThan(0);
    await expect.poll(async () => (await compare(page)).painted, { timeout: 6000 }).toBe(0);
    await expect(page.locator(".stage")).not.toHaveAttribute("data-active", "");
  });
}

test("减少动态效果时没有触点，也不会播放", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page, configs.fur!);
  await expect(page.locator(".stage")).toHaveAttribute("data-reduced", "");
  await expect(page.getByRole("button", { name: "顺着背毛轻抚" })).toBeHidden();
  const box = (await page.locator(".stage").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await page.waitForTimeout(150);
  await page.mouse.up();
  expect((await compare(page)).painted).toBe(0);
});

test("没有动效配置或配置无效时只显示原照", async ({ page }) => {
  await ready(page, null);
  await expect(page.locator("figure.motion")).toHaveCount(0);
  await expect(page.locator("article").getByRole("img", { name: "窗边" })).toBeVisible();
  expect(readMotionConfig({ ...configs.fur, max_shift_px: 99 })).toBeNull();
});

test("没有动效的照片不受影响，鼠标在作用区外按下也不触发", async ({ page }) => {
  await ready(page, configs.fur!);
  const box = (await page.locator(".stage").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.85);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.9);
  await page.waitForTimeout(120);
  await page.mouse.up();
  expect((await compare(page)).painted).toBe(0);
});
