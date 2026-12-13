import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { renderStoryDocument } from "@/features/public/story/document";
import { buildStoryData, type StoryItem } from "@/features/public/story/model";
import type { MotionConfig } from "@/features/public/story/motion-config";
import { PipelineError, type RehearsalResult } from "./pipeline";
import { evaluateGates, type PeakMeasure, type ViewMetrics } from "./metrics";

type Box = readonly [number, number, number, number];
type View = Readonly<{ name: "mobile" | "desktop"; width: number; height: number; mobile: boolean }>;
const VIEWS: readonly View[] = [
  { name: "mobile", width: 390, height: 844, mobile: true },
  { name: "desktop", width: 1440, height: 900, mobile: false },
];

/** The page exactly as readers get it, with this one photo and effect, and no network. */
export function rehearsalDocument(photo: { bytes: Uint8Array; mime: string }, config: MotionConfig): string {
  const src = `data:${photo.mime};base64,${Buffer.from(photo.bytes).toString("base64")}`;
  const items: StoryItem[] = [{
    itemId: "rehearsal", currentVersionId: "rehearsal-version", kind: "photo", localDate: null, sortOrder: 0,
    submissionId: "rehearsal", publicMediaRef: src,
  }];
  return renderStoryDocument(buildStoryData(items, { altFallback: "rehearsal", motion: new Map([["rehearsal-version", config]]) }));
}

function regionBox(config: MotionConfig): Box {
  const xs = config.region.map(([x]) => x);
  const ys = config.region.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** The same comparison the end-to-end tests use: canvas pixels against the original drawn the way the page draws it. */
function measure(page: Page, box: Box): Promise<PeakMeasure> {
  return page.evaluate((region) => {
    const figure = document.querySelector("figure.motion");
    const img = figure?.querySelector("img");
    const canvas = figure?.querySelector("canvas");
    if (!img || !canvas) return { painted: 0, insideChanged: 0, outsideChanged: 0, total: 0, regionPixels: 0 };
    const reference = document.createElement("canvas");
    reference.width = canvas.width;
    reference.height = canvas.height;
    const referenceContext = reference.getContext("2d");
    const context = canvas.getContext("2d");
    if (!referenceContext || !context) return { painted: 0, insideChanged: 0, outsideChanged: 0, total: 0, regionPixels: 0 };
    const rect = img.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    referenceContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    referenceContext.drawImage(img, 0, 0, rect.width, rect.height);
    const a = referenceContext.getImageData(0, 0, reference.width, reference.height).data;
    const b = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const margin = 4;
    const [left, top, right, bottom] = region;
    const x0 = left * canvas.width - margin, y0 = top * canvas.height - margin;
    const x1 = right * canvas.width + margin, y1 = bottom * canvas.height + margin;
    let painted = 0, insideChanged = 0, outsideChanged = 0;
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const i = (y * canvas.width + x) * 4;
        if ((b[i + 3] ?? 0) === 0) continue;
        painted += 1;
        const diff = Math.abs((a[i] ?? 0) - (b[i] ?? 0)) + Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)) + Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0));
        if (diff <= 24) continue;
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) insideChanged += 1;
        else outsideChanged += 1;
      }
    }
    const regionPixels = (right - left) * canvas.width * (bottom - top) * canvas.height;
    return { painted, insideChanged, outsideChanged, total: canvas.width * canvas.height, regionPixels };
  }, box);
}

/** A drag in CSS pixels that suits the effect. */
function gesture(config: MotionConfig): [number, number] {
  if (config.effect === "fur_stroke") {
    const length = Math.hypot(...config.grain) || 1;
    return [(config.grain[0] / length) * 110, (config.grain[1] / length) * 110];
  }
  if (config.effect === "glass_bead_drag") return [config.sweep_px[0] * 2, Math.max(60, config.sweep_px[1] * 2)];
  return [30, 100];
}

async function untilClear(page: Page, box: Box, timeoutMs: number): Promise<number> {
  const stop = Date.now() + timeoutMs;
  let painted = (await measure(page, box)).painted;
  while (painted > 0 && Date.now() < stop) {
    await page.waitForTimeout(150);
    painted = (await measure(page, box)).painted;
  }
  return painted;
}

async function rehearseView(browser: Browser, html: string, config: MotionConfig, view: View, outDir: string, wanted: readonly string[]) {
  const frames: string[] = [];
  const box = regionBox(config);
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height }, isMobile: view.mobile, hasTouch: view.mobile, reducedMotion: "no-preference",
  });
  try {
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", () => pageErrors.push("page_error"));
    await page.setContent(html);
    await page.locator("article figure img").evaluate((node: HTMLImageElement) => node.decode());
    const stage = page.locator(".stage");
    await stage.waitFor({ state: "attached", timeout: 15_000 });
    await page.locator(".stage[data-ready]").waitFor({ state: "attached", timeout: 15_000 });
    await stage.scrollIntoViewIfNeeded();
    const shot = async (label: string) => {
      const file = join(outDir, `${view.name}-${label}.png`);
      await stage.screenshot({ path: file });
      frames.push(file);
    };

    const baselinePainted = (await measure(page, box)).painted;
    await shot("original");

    const hotspot = page.locator(".hotspot");
    const hotspotBox = await hotspot.boundingBox();
    const stageBox = await stage.boundingBox();
    const hotspotInfo = hotspotBox && stageBox ? {
      width: hotspotBox.width, height: hotspotBox.height,
      insidePhoto: hotspotBox.x + hotspotBox.width / 2 >= stageBox.x && hotspotBox.x + hotspotBox.width / 2 <= stageBox.x + stageBox.width &&
        hotspotBox.y + hotspotBox.height / 2 >= stageBox.y && hotspotBox.y + hotspotBox.height / 2 <= stageBox.y + stageBox.height,
    } : null;

    let peak: PeakMeasure = { painted: 0, insideChanged: 0, outsideChanged: 0, total: 0, regionPixels: 0 };
    let resetPainted = 0;
    if (hotspotBox) {
      const start = { x: hotspotBox.x + hotspotBox.width / 2, y: hotspotBox.y + hotspotBox.height / 2 };
      const [dx, dy] = gesture(config);
      const drag = async (from: { x: number; y: number }, vx: number, vy: number, label: string | null) => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        for (let step = 1; step <= 12; step += 1) {
          await page.mouse.move(from.x + (vx * step) / 12, from.y + (vy * step) / 12);
          if (label && step === 3) await shot(`${label}-start`);
        }
        await page.waitForTimeout(160);
      };
      await drag(start, dx, dy, "gesture");
      peak = await measure(page, box);
      await shot("peak");
      await page.mouse.up();
      await shot("release");
      resetPainted = await untilClear(page, box, 7_000);
      await shot("reset");

      // Evidence a review asked for: the opposite stroke, and a stroke from another place in the area.
      if (wanted.length) {
        await drag(start, -dx, -dy, null);
        await shot("evidence-reverse");
        await page.mouse.up();
        await untilClear(page, box, 7_000);
        const stageBoxNow = await stage.boundingBox();
        if (stageBoxNow && !view.mobile) {
          const other = { x: stageBoxNow.x + ((box[0] + box[2]) / 2) * stageBoxNow.width, y: stageBoxNow.y + ((box[1] + box[3]) / 2) * stageBoxNow.height };
          await drag(other, dx, dy, null);
          await shot("evidence-elsewhere");
          await page.mouse.up();
          await untilClear(page, box, 7_000);
        }
      }
    }

    // Keyboard: Enter on the hotspot plays one demonstration.
    let keyboardDemoPainted = 0;
    if (hotspotBox) {
      await hotspot.focus();
      await page.keyboard.press("Enter");
      const stop = Date.now() + 3_000;
      while (Date.now() < stop) {
        keyboardDemoPainted = Math.max(keyboardDemoPainted, (await measure(page, box)).painted);
        if (keyboardDemoPainted > 0) break;
        await page.waitForTimeout(80);
      }
      await untilClear(page, box, 7_000);
    }

    return { frames, metrics: { viewport: view.name, baselinePainted, peak, resetPainted, hotspot: hotspotInfo, pageErrors, keyboardDemoPainted, reducedMotionHotspotHidden: false } satisfies ViewMetrics };
  } finally {
    await context.close();
  }
}

async function reducedMotionHides(browser: Browser, html: string): Promise<boolean> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    await page.locator(".stage").waitFor({ state: "attached", timeout: 15_000 });
    await page.waitForTimeout(300);
    return (await page.locator(".hotspot").isHidden()) && (await page.locator(".stage[data-reduced]").count()) === 1;
  } finally {
    await context.close();
  }
}

export type RehearseOptions = Readonly<{
  photo: { bytes: Uint8Array; mime: string };
  config: MotionConfig;
  outDir: string;
  chromiumPath?: string;
  wanted?: readonly string[];
}>;

/** Runs the effect in a real browser on two screen sizes and judges it against the objective gates. */
export async function rehearse(options: RehearseOptions): Promise<RehearsalResult> {
  await mkdir(options.outDir, { recursive: true });
  let browser: Browser;
  try {
    browser = await chromium.launch({ headless: true, ...(options.chromiumPath ? { executablePath: options.chromiumPath } : {}) });
  } catch {
    throw new PipelineError("browser_unavailable");
  }
  try {
    const html = rehearsalDocument(options.photo, options.config);
    const reduced = await reducedMotionHides(browser, html);
    const views: ViewMetrics[] = [];
    const frames: string[] = [];
    for (const view of VIEWS) {
      const done = await rehearseView(browser, html, options.config, view, options.outDir, options.wanted ?? []);
      views.push({ ...done.metrics, reducedMotionHotspotHidden: reduced });
      frames.push(...done.frames);
    }
    const verdict = evaluateGates(views);
    return { passed: verdict.passed, failures: verdict.failures, metrics: views, frames };
  } catch (error) {
    if (error instanceof PipelineError) throw error;
    throw new PipelineError("browser_crash");
  } finally {
    await browser.close().catch(() => undefined);
  }
}
