import { describe, expect, it } from "vitest";
import type { StoryItem } from "./model";
import { resolveStoryState } from "./story-state";

const config = {
  version: 1, effect: "fabric_pull", region: [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]], anchor: [0.4, 0.4], hint: "轻拉", max_pull_px: 70, strength: 0.8,
};
const photo = (version: string, over: Partial<StoryItem & { hasReplacement: boolean }> = {}): StoryItem & { hasReplacement?: boolean } =>
  ({ itemId: "i-" + version, currentVersionId: version, kind: "photo", localDate: null, sortOrder: 0, publicMediaRef: "/api/media/" + version, ...over });
const normal = { forcedStatic: false, sample: false };

describe("resolveStoryState", () => {
  it("is ready only for photos that have a finished result, and shows the effect where there is one", () => {
    const state = resolveStoryState([photo("a"), photo("b"), photo("c")], [
      { version_id: "a", outcome: "motion", config },
      { version_id: "b", outcome: "static", config: null },
    ], normal);
    expect([...state.ready].sort()).toEqual(["a", "b"]);
    expect([...state.motion.keys()]).toEqual(["a"]);
  });

  it("shows the original, not an effect, when the stored configuration no longer validates", () => {
    const state = resolveStoryState([photo("a")], [{ version_id: "a", outcome: "motion", config: { ...config, max_pull_px: 999 } }], normal);
    expect(state.ready.has("a")).toBe(true);
    expect(state.motion.size).toBe(0);
  });

  it("does not wait for the emergency switch, for Preview samples, or when results cannot be read", () => {
    const items = [photo("a"), photo("b")];
    for (const [rows, options] of [
      [[], { forcedStatic: true, sample: false }],
      [[], { forcedStatic: false, sample: true }],
      [null, normal],
    ] as const) {
      const state = resolveStoryState(items, rows, options);
      expect([...state.ready].sort()).toEqual(["a", "b"]);
      expect(state.motion.size).toBe(0);
    }
  });

  it("never shows an effect on a replaced picture, and does not wait for one", () => {
    const state = resolveStoryState([photo("a", { hasReplacement: true })], [{ version_id: "a", outcome: "motion", config }], normal);
    expect(state.ready.has("a")).toBe(true);
    expect(state.motion.size).toBe(0);
  });

  it("ignores diaries and photos without a picture", () => {
    const diary: StoryItem = { itemId: "d", currentVersionId: "d1", kind: "diary", localDate: null, sortOrder: 0, diaryText: "x" };
    const noMedia = photo("z", { publicMediaRef: undefined });
    expect(resolveStoryState([diary, noMedia], [], normal).ready.size).toBe(0);
  });
});
