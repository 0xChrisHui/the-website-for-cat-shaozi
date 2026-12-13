/**
 * Objective gates for a rehearsed effect. They run before any model is asked, so an effect that does not move,
 * leaks outside its area or does not come back never reaches a review. Tunable in one place.
 */
export const GATES = {
  /** Changed pixels inside the action area at the peak, as a share of the area's bounding box. */
  minInsideRatio: 0.015,
  /** Changed pixels outside the area (beyond a few pixels of edge), as a share of the whole photo. */
  maxOutsideRatio: 0.002,
  /** The canvas must be empty at rest and after the effect settles. */
  maxPaintedAtRest: 0,
  /** CSS pixels. */
  minHotspot: 44,
} as const;

export type PeakMeasure = Readonly<{ painted: number; insideChanged: number; outsideChanged: number; total: number; regionPixels: number }>;

export type ViewMetrics = Readonly<{
  viewport: "mobile" | "desktop";
  baselinePainted: number;
  peak: PeakMeasure;
  resetPainted: number;
  hotspot: Readonly<{ width: number; height: number; insidePhoto: boolean }> | null;
  pageErrors: readonly string[];
  keyboardDemoPainted: number;
  reducedMotionHotspotHidden: boolean;
}>;

export type GateResult = Readonly<{ passed: boolean; failures: readonly string[] }>;

/** Failure codes are short and stable. They end up in the history, so they never carry text from the photo. */
export function evaluateGates(views: readonly ViewMetrics[]): GateResult {
  const failures = new Set<string>();
  if (!views.length) failures.add("no_measurement");
  for (const view of views) {
    const { peak } = view;
    if (view.baselinePainted > GATES.maxPaintedAtRest) failures.add("baseline_not_clean");
    if (!(peak.regionPixels > 0) || peak.insideChanged / peak.regionPixels < GATES.minInsideRatio) failures.add("no_visible_change");
    if (peak.total > 0 && peak.outsideChanged / peak.total > GATES.maxOutsideRatio) failures.add("leak");
    if (view.resetPainted > GATES.maxPaintedAtRest) failures.add("no_reset");
    if (!view.hotspot) failures.add("hotspot_missing");
    else {
      if (view.hotspot.width < GATES.minHotspot || view.hotspot.height < GATES.minHotspot) failures.add("hotspot_small");
      if (!view.hotspot.insidePhoto) failures.add("hotspot_outside");
    }
    if (view.pageErrors.length) failures.add("page_error");
    if (view.keyboardDemoPainted <= 0) failures.add("keyboard_unavailable");
    if (!view.reducedMotionHotspotHidden) failures.add("reduced_motion_active");
  }
  return { passed: failures.size === 0, failures: [...failures] };
}
