import { describe, expect, it } from "vitest";
import { EFFECTS, PARAM_RANGES, motionCapabilities, motionConfigSchema, pointInPolygon, polygonArea, readMotionConfig } from "./motion-config";

const square = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]] as const;
const base = { version: 1, region: square, anchor: [0.4, 0.4], hint: "顺着背毛轻抚" };
const fur = { ...base, effect: "fur_stroke", grain: [1, 0], max_shift_px: 6, settle_ms: 1500, hover_ms: 800 };
const glass = {
  ...base, effect: "glass_bead_drag", beads: [{ center: [0.4, 0.4], radii_px: [12, 16] }],
  sweep_px: [0, 30], travel_limit_px: 100, release_delay_ms: 150, hint: "拨一下雨珠",
};
const fabric = { ...base, effect: "fabric_pull", max_pull_px: 70, strength: 0.8, hint: "轻拉毛巾" };

describe("a valid configuration", () => {
  it.each([["fur_stroke", fur], ["glass_bead_drag", glass], ["fabric_pull", fabric]])("is accepted for %s", (_name, config) => {
    expect(motionConfigSchema.safeParse(config).success).toBe(true);
    expect(readMotionConfig(config)).not.toBeNull();
  });
});

describe("rejection", () => {
  const rejected = (config: unknown) => readMotionConfig(config) === null;

  it("rejects values just outside every numeric range", () => {
    for (const effect of EFFECTS) {
      const config = effect === "fur_stroke" ? fur : effect === "glass_bead_drag" ? glass : fabric;
      for (const [name, range] of Object.entries(PARAM_RANGES[effect])) {
        if (!(name in config) || Array.isArray((config as Record<string, unknown>)[name])) continue;
        expect(rejected({ ...config, [name]: range.min - 1 }), `${effect}.${name} below`).toBe(true);
        expect(rejected({ ...config, [name]: range.max + 1 }), `${effect}.${name} above`).toBe(true);
        expect(rejected({ ...config, [name]: range.min }), `${effect}.${name} at min`).toBe(false);
        expect(rejected({ ...config, [name]: range.max }), `${effect}.${name} at max`).toBe(false);
      }
    }
  });

  it("rejects the sweep and the bead radii just outside their ranges, per axis", () => {
    const { min, max } = PARAM_RANGES.glass_bead_drag.sweep_px;
    for (const bad of [[min - 1, 0], [0, max + 1]]) expect(rejected({ ...glass, sweep_px: bad })).toBe(true);
    for (const ok of [[min, max], [max, min]]) expect(rejected({ ...glass, sweep_px: ok })).toBe(false);
    const radius = PARAM_RANGES.glass_bead_drag.bead_radius_px;
    for (const bad of [[radius.min - 1, 12], [12, radius.max + 1]]) {
      expect(rejected({ ...glass, beads: [{ center: [0.4, 0.4], radii_px: bad }] })).toBe(true);
    }
    expect(rejected({ ...glass, beads: [] })).toBe(true);
    expect(rejected({ ...glass, beads: Array.from({ length: 7 }, () => glass.beads[0]) })).toBe(true);
  });

  it("rejects a region that is too small, too large or too short", () => {
    expect(rejected({ ...fur, region: [[0.4, 0.4], [0.45, 0.4], [0.45, 0.45]], anchor: [0.43, 0.41] })).toBe(true);
    expect(rejected({ ...fur, region: [[0, 0], [1, 0], [1, 1], [0, 1]], anchor: [0.5, 0.5] })).toBe(true);
    expect(rejected({ ...fur, region: [[0.2, 0.2], [0.6, 0.2]] })).toBe(true);
  });

  it("rejects points outside the photo", () => {
    expect(rejected({ ...fur, region: [[0.2, 0.2], [1.2, 0.2], [0.6, 0.6]] })).toBe(true);
  });

  it("rejects an anchor outside the region, and a first bead outside it", () => {
    expect(rejected({ ...fur, anchor: [0.9, 0.9] })).toBe(true);
    expect(rejected({ ...glass, beads: [{ center: [0.9, 0.9], radii_px: [12, 16] }] })).toBe(true);
  });

  it("rejects an empty or too long hint, counting characters rather than code units", () => {
    expect(rejected({ ...fur, hint: "" })).toBe(true);
    expect(rejected({ ...fur, hint: "一二三四五六七八九十一二三" })).toBe(true);
    expect(rejected({ ...fur, hint: "一二三四五六七八九十一二" })).toBe(false);
    expect(rejected({ ...fur, hint: "🐱".repeat(12) })).toBe(false);
  });

  it("rejects unknown effects, extra keys, a wrong version and garbage", () => {
    expect(rejected({ ...fur, effect: "page_curl" })).toBe(true);
    expect(rejected({ ...fur, assets: { smooth: "x" } })).toBe(true);
    expect(rejected({ ...fur, version: 2 })).toBe(true);
    for (const garbage of [null, undefined, 3, "x", [], {}]) expect(rejected(garbage)).toBe(true);
  });
});

describe("geometry", () => {
  it("measures area and containment", () => {
    expect(polygonArea(square)).toBeCloseTo(0.16);
    expect(pointInPolygon([0.4, 0.4], square)).toBe(true);
    expect(pointInPolygon([0.7, 0.4], square)).toBe(false);
  });
});

describe("capabilities", () => {
  const capabilities = motionCapabilities();

  it("lists every effect with the same ranges the validator uses", () => {
    expect(capabilities.effects.map((effect) => effect.effect_id)).toEqual([...EFFECTS]);
    const furParams = capabilities.effects[0]?.params.find((param) => param.name === "max_shift_px");
    expect(furParams).toMatchObject(PARAM_RANGES.fur_stroke.max_shift_px);
  });

  it("promises no derived assets, and names the hotspot style", () => {
    expect(capabilities.hotspot.style_id).toBe("ring-dot-v1");
    expect(capabilities.assets).toMatch(/none/);
  });
});

describe("capabilities describe every parameter a configuration needs", () => {
  const samples = { fur_stroke: fur, glass_bead_drag: glass, fabric_pull: fabric } as const;
  const common = new Set(["version", "effect", "region", "anchor", "hint"]);

  it.each(EFFECTS)("%s: a model told only the capabilities can fill in every required key", (effect) => {
    const listed = new Set(motionCapabilities().effects.find((entry) => entry.effect_id === effect)!.params.map((param) => param.name));
    const required = Object.keys(samples[effect]).filter((key) => !common.has(key));
    expect(required.filter((key) => !listed.has(key))).toEqual([]);
  });

  it("gives the structured parameters a shape and a meaning", () => {
    const params = motionCapabilities().effects.find((entry) => entry.effect_id === "fur_stroke")!.params;
    expect(params.find((param) => param.name === "grain")).toMatchObject({ shape: expect.stringContaining("dx") });
  });
});
