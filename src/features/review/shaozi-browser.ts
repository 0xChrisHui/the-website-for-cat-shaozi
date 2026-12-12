import { chromium } from "@playwright/test";
import type { z } from "zod";
import type { motionArea } from "@/lib/contracts/shaozi-story";
import { renderShaozi } from "@/features/public/story/shaozi";

const itemId = "00000000-0000-4000-8000-000000000001";
const origin = "https://shaozi-preview.invalid";

export async function rehearseStoryPhoto(photo: Buffer, overlay: Buffer, area: z.infer<typeof motionArea>, signal: AbortSignal) {
  const browser = await chromium.launch({ timeout: 15_000 });
  const abort = () => { void browser.close().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    const html = renderShaozi([{
      itemId, currentVersionId: itemId, submissionId: itemId,
      localDate: null, sortOrder: 0, kind: "photo", publicMediaRef: "/photo.webp",
      storyReady: true, storyMotion: { ...area, digest: "0".repeat(32) },
    }]);
    const desktop = await browser.newPage({ viewport: { width: 1120, height: 840 } });
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    for (const page of [desktop, mobile]) {
      page.setDefaultTimeout(5_000);
      await page.route("**/*", async (route) => {
        const request = new URL(route.request().url());
        if (request.origin !== origin) return route.abort();
        if (request.pathname === "/") return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
        if (request.pathname === "/photo.webp") return route.fulfill({ contentType: "image/webp", body: photo });
        if (request.pathname === "/story-texture/" + itemId + ".webp") {
          return route.fulfill({ contentType: "image/webp", body: overlay });
        }
        return route.abort();
      });
      await page.goto(origin);
      await page.locator(".motion-layer").evaluate((image: HTMLImageElement) => image.decode());
    }
    const frame = desktop.locator("#story .frame");
    const layer = frame.locator(".motion-layer");
    const touch = mobile.getByRole("button", { name: area.hint });
    await touch.tap();
    const mobilePeak = await mobile.locator(".motion-layer").evaluate((image) => Number(image.style.opacity));
    if (mobilePeak !== 1) throw new Error("Story 触点试演失败");
    await frame.scrollIntoViewIfNeeded();
    const original = await frame.screenshot({ type: "jpeg", quality: 80 });
    const bounds = await frame.boundingBox();
    if (!bounds) throw new Error("Story 试演照片不可见");
    // Start inside the active ellipse and away from the button's hit area.
    const startX = bounds.x + (area.x + area.rx * 0.55) * bounds.width;
    const startY = bounds.y + area.y * bounds.height;
    const useDrag = area.rx * 0.55 * bounds.width > 25;
    if (useDrag) {
      const angle = area.angle * Math.PI / 180;
      await desktop.mouse.move(startX, startY);
      await desktop.mouse.down();
      await desktop.mouse.move(startX + Math.cos(angle) * 12, startY + Math.sin(angle) * 12);
      if (!await layer.evaluate((image) => Number(image.style.opacity) > 0)) throw new Error("Story 拖动起手无反馈");
      const contact = await frame.screenshot({ type: "jpeg", quality: 80 });
      await desktop.mouse.move(startX + Math.cos(angle) * 35, startY + Math.sin(angle) * 35);
      const peak = await frame.screenshot({ type: "jpeg", quality: 80 });
      await desktop.mouse.up();
      const release = await frame.screenshot({ type: "jpeg", quality: 80 });
      await desktop.waitForFunction(() => Number(getComputedStyle(document.querySelector(".motion-layer")!).opacity) === 0);
      const reset = await frame.screenshot({ type: "jpeg", quality: 80 });
      return [original, contact, peak, release, reset];
    }
    // Small regions still support the keyboard and dedicated touch target.
    const hotspot = desktop.getByRole("button", { name: area.hint });
    await hotspot.press("Enter");
    await hotspot.blur();
    const peak = await frame.screenshot({ type: "jpeg", quality: 80 });
    await desktop.waitForFunction(() => Number(getComputedStyle(document.querySelector(".motion-layer")!).opacity) === 0);
    const reset = await frame.screenshot({ type: "jpeg", quality: 80 });
    return [original, peak, reset];
  } finally {
    signal.removeEventListener("abort", abort);
    await browser.close();
  }
}
