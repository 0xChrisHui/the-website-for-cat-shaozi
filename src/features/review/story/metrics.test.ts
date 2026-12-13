import { describe, expect, it } from "vitest";
import { GATES, evaluateGates, type ViewMetrics } from "./metrics";

const good = (over: Partial<ViewMetrics> = {}): ViewMetrics => ({
  viewport: "mobile", baselinePainted: 0,
  peak: { painted: 50_000, insideChanged: 4_000, outsideChanged: 10, total: 400_000, regionPixels: 60_000 },
  resetPainted: 0, hotspot: { width: 44, height: 44, insidePhoto: true }, pageErrors: [], keyboardDemoPainted: 900, reducedMotionHotspotHidden: true,
  ...over,
});

describe("evaluateGates", () => {
  it("passes a clean rehearsal on every viewport", () => {
    expect(evaluateGates([good(), good({ viewport: "desktop" })])).toEqual({ passed: true, failures: [] });
  });

  it("fails without any measurement", () => {
    expect(evaluateGates([])).toEqual({ passed: false, failures: ["no_measurement"] });
  });

  it.each([
    ["baseline_not_clean", { baselinePainted: 1 }],
    ["no_reset", { resetPainted: 5 }],
    ["hotspot_small", { hotspot: { width: 43, height: 60, insidePhoto: true } }],
    ["hotspot_outside", { hotspot: { width: 44, height: 44, insidePhoto: false } }],
    ["hotspot_missing", { hotspot: null }],
    ["page_error", { pageErrors: ["TypeError"] }],
    ["keyboard_unavailable", { keyboardDemoPainted: 0 }],
    ["reduced_motion_active", { reducedMotionHotspotHidden: false }],
  ] as const)("names %s", (code, over) => {
    expect(evaluateGates([good(over as Partial<ViewMetrics>)]).failures).toEqual([code]);
  });

  it("needs a visible change, measured against the size of the action area", () => {
    const peak = (insideChanged: number) => ({ painted: 1, insideChanged, outsideChanged: 0, total: 400_000, regionPixels: 60_000 });
    const edge = Math.ceil(GATES.minInsideRatio * 60_000);
    expect(evaluateGates([good({ peak: peak(edge - 1) })]).failures).toEqual(["no_visible_change"]);
    expect(evaluateGates([good({ peak: peak(edge) })]).passed).toBe(true);
    expect(evaluateGates([good({ peak: { ...peak(edge), regionPixels: 0 } })]).failures).toEqual(["no_visible_change"]);
  });

  it("rejects changes outside the action area above the limit", () => {
    const limit = Math.floor(GATES.maxOutsideRatio * 400_000);
    const peak = (outsideChanged: number) => ({ painted: 1, insideChanged: 4_000, outsideChanged, total: 400_000, regionPixels: 60_000 });
    expect(evaluateGates([good({ peak: peak(limit) })]).passed).toBe(true);
    expect(evaluateGates([good({ peak: peak(limit + 1) })]).failures).toEqual(["leak"]);
  });

  it("collects every problem once, even across viewports", () => {
    const bad = good({ resetPainted: 9, pageErrors: ["x"] });
    expect([...evaluateGates([bad, { ...bad, viewport: "desktop" }]).failures].sort()).toEqual(["no_reset", "page_error"]);
  });
});
