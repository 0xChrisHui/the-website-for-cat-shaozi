import { z } from "zod";
import { countGraphemes } from "@/features/public/diary/parse";

/**
 * The configuration of one Story photo's interaction. Coordinates are normalised to the original photo (0..1),
 * so the page can place them on any crop. Written by the motion pipeline, validated again before it is shown.
 */
export const MOTION_VERSION = 1;
export const HINT_MAX = 12;
export const REGION_AREA = { min: 0.01, max: 0.6 } as const;

/** One table feeds both the validator and the capabilities handed to the model, so they cannot disagree. */
export const PARAM_RANGES = {
  fur_stroke: {
    max_shift_px: { min: 2, max: 12, unit: "px of the original photo" },
    settle_ms: { min: 900, max: 2400, unit: "ms" },
    hover_ms: { min: 500, max: 1200, unit: "ms" },
  },
  glass_bead_drag: {
    sweep_px: { min: -60, max: 60, unit: "px, per axis" },
    travel_limit_px: { min: 40, max: 160, unit: "px" },
    release_delay_ms: { min: 80, max: 300, unit: "ms" },
    bead_radius_px: { min: 4, max: 60, unit: "px" },
  },
  fabric_pull: {
    max_pull_px: { min: 40, max: 110, unit: "px" },
    strength: { min: 0.5, max: 1, unit: "ratio" },
  },
} as const;

export const EFFECTS = ["fur_stroke", "glass_bead_drag", "fabric_pull"] as const;
export type EffectId = (typeof EFFECTS)[number];

const unit = z.number().min(0).max(1);
const point = z.tuple([unit, unit]);
const between = (min: number, max: number) => z.number().min(min).max(max);
const r = PARAM_RANGES;

const common = {
  version: z.literal(MOTION_VERSION),
  region: z.array(point).min(3).max(64),
  anchor: point,
  hint: z.string().refine((text) => countGraphemes(text) >= 1 && countGraphemes(text) <= HINT_MAX, `1..${HINT_MAX} characters`),
};

const furStroke = z.object({
  ...common,
  effect: z.literal("fur_stroke"),
  grain: z.tuple([between(-1, 1), between(-1, 1)]),
  max_shift_px: between(r.fur_stroke.max_shift_px.min, r.fur_stroke.max_shift_px.max),
  settle_ms: between(r.fur_stroke.settle_ms.min, r.fur_stroke.settle_ms.max),
  hover_ms: between(r.fur_stroke.hover_ms.min, r.fur_stroke.hover_ms.max),
}).strict();

const glassBeadDrag = z.object({
  ...common,
  effect: z.literal("glass_bead_drag"),
  beads: z.array(z.object({
    center: point,
    radii_px: z.tuple([
      between(r.glass_bead_drag.bead_radius_px.min, r.glass_bead_drag.bead_radius_px.max),
      between(r.glass_bead_drag.bead_radius_px.min, r.glass_bead_drag.bead_radius_px.max),
    ]),
  }).strict()).min(1).max(6),
  sweep_px: z.tuple([
    between(r.glass_bead_drag.sweep_px.min, r.glass_bead_drag.sweep_px.max),
    between(r.glass_bead_drag.sweep_px.min, r.glass_bead_drag.sweep_px.max),
  ]),
  travel_limit_px: between(r.glass_bead_drag.travel_limit_px.min, r.glass_bead_drag.travel_limit_px.max),
  release_delay_ms: between(r.glass_bead_drag.release_delay_ms.min, r.glass_bead_drag.release_delay_ms.max),
}).strict();

const fabricPull = z.object({
  ...common,
  effect: z.literal("fabric_pull"),
  max_pull_px: between(r.fabric_pull.max_pull_px.min, r.fabric_pull.max_pull_px.max),
  strength: between(r.fabric_pull.strength.min, r.fabric_pull.strength.max),
}).strict();

export function polygonArea(points: readonly (readonly [number, number])[]): number {
  let sum = 0;
  points.forEach(([x1, y1], index) => {
    const [x2, y2] = points[(index + 1) % points.length] ?? [x1, y1];
    sum += x1 * y2 - x2 * y1;
  });
  return Math.abs(sum) / 2;
}

export function pointInPolygon(point: readonly [number, number], polygon: readonly (readonly [number, number])[]): boolean {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i] ?? [0, 0];
    const [xj, yj] = polygon[j] ?? [0, 0];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const motionConfigSchema = z.discriminatedUnion("effect", [furStroke, glassBeadDrag, fabricPull]).superRefine((config, ctx) => {
  const area = polygonArea(config.region);
  if (area < REGION_AREA.min || area > REGION_AREA.max) {
    ctx.addIssue({ code: "custom", path: ["region"], message: `region area must be ${REGION_AREA.min}..${REGION_AREA.max} of the photo` });
  }
  if (!pointInPolygon(config.anchor, config.region)) {
    ctx.addIssue({ code: "custom", path: ["anchor"], message: "anchor must lie inside the region" });
  }
  if (config.effect === "glass_bead_drag" && !pointInPolygon(config.beads[0]?.center ?? [-1, -1], config.region)) {
    ctx.addIssue({ code: "custom", path: ["beads", 0, "center"], message: "the first bead must lie inside the region" });
  }
});

export type MotionConfig = z.infer<typeof motionConfigSchema>;

/** Returns the config if it is valid, otherwise null. The page then shows the original photo. */
export function readMotionConfig(value: unknown): MotionConfig | null {
  const parsed = motionConfigSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Parameters that are not a single number, so the numeric range table cannot describe them. Every required key must appear. */
export const STRUCTURED_PARAMS: Record<EffectId, readonly { name: string; shape: string; meaning: string }[]> = {
  fur_stroke: [
    { name: "grain", shape: "[dx, dy], each -1..1", meaning: "the direction the fur lies along, in the photo; the stroke follows it" },
  ],
  glass_bead_drag: [
    { name: "beads", shape: "1..6 items of { center: [x, y] in 0..1, radii_px: [rx, ry] }", meaning: "the droplets that can be dragged; the first must lie inside the region" },
    { name: "sweep_px", shape: "[dx, dy] in photo pixels", meaning: "how far and which way a drag moves the main droplet" },
  ],
  fabric_pull: [],
};

const GESTURES: Record<EffectId, string> = {
  fur_stroke: "short_drag",
  glass_bead_drag: "press_drag",
  fabric_pull: "press_drag",
};

/** What the processor can do, in the shape the plan phase of the motion prompt expects. */
export function motionCapabilities() {
  return {
    version: MOTION_VERSION,
    coordinates: "normalised to the original photo, 0..1, origin top-left",
    region: { points: { min: 3, max: 64 }, area_of_photo: REGION_AREA },
    hotspot: { style_id: "ring-dot-v1", max_hint_characters: HINT_MAX },
    effects: EFFECTS.map((effect) => ({
      effect_id: effect,
      gesture: GESTURES[effect],
      params: [
        ...Object.entries(PARAM_RANGES[effect]).filter(([name]) => !STRUCTURED_PARAMS[effect].some((param) => param.name === name))
          .map(([name, range]) => ({ name, ...range })),
        ...STRUCTURED_PARAMS[effect].map(({ name, shape, meaning }) => ({ name, shape, meaning })),
      ],
    })),
    assets: "none: every effect is computed from the original photo in the page",
  };
}
