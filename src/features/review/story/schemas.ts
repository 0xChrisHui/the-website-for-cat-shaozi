import { z } from "zod";
import { MOTION_VERSION, readMotionConfig, type MotionConfig } from "@/features/public/story/motion-config";

/**
 * What the model returns, in the shape the motion prompt defines. Unknown extra fields are dropped, not trusted.
 * The only thing that ever reaches the page is a MotionConfig that passes its own strict validation.
 */
const text = (max: number) => z.string().max(max);
/** Free text the model writes for people. Often a sentence, sometimes a list. Either is kept as a list. */
const notes = z.union([z.array(z.string().max(800)).max(12), z.string().max(1600)]).transform((value) => (typeof value === "string" ? [value] : value));
const polygon = z.array(z.tuple([z.number(), z.number()])).min(3).max(64);

const candidate = z.object({
  target: z.enum(["cat", "environment"]),
  idea: text(600),
  verdict: z.enum(["chosen", "fallback", "rejected"]),
  why: text(1200),
});

const selected = z.object({
  target: z.enum(["cat", "environment"]),
  effect_id: z.string().min(1).max(40),
  region: polygon,
  protect: notes.default([]),
  gesture: text(400).optional(),
  on_start: text(800).optional(),
  on_move: text(800).optional(),
  on_end: text(800).optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  hotspot: z.object({ style_id: z.literal("ring-dot-v1"), anchor: z.tuple([z.number(), z.number()]), hint: text(60) }),
  reduced_motion: text(800).optional(),
});

export const planSchema = z.object({
  photo_id: z.string().min(1).max(80),
  phase: z.literal("plan"),
  decision: z.enum(["render", "static"]),
  observation: text(2000).default(""),
  candidates: z.array(candidate).max(6).default([]),
  selected: selected.nullable().default(null),
  reason: text(1500).default(""),
  qa_status: z.enum(["pending", "not_applicable"]).default("pending"),
}).refine((plan) => (plan.decision === "render") === (plan.selected !== null), "render needs selected, static must not have it");

export const reviewSchema = z.object({
  photo_id: z.string().min(1).max(80),
  phase: z.literal("review"),
  decision: z.enum(["accept", "try_next", "needs_evidence", "static"]),
  observed: text(1000).default(""),
  issues: z.array(text(300)).max(12).default([]),
  next_candidate: z.object({ target: z.enum(["cat", "environment"]).optional(), idea: text(160).optional(), effect_id: text(40).optional() }).nullable().default(null),
  missing_evidence: z.array(text(200)).max(10).default([]),
}).refine((review) => review.decision !== "needs_evidence" || review.missing_evidence.length > 0, "needs_evidence must list what is missing");

export type Plan = z.infer<typeof planSchema>;
export type Review = z.infer<typeof reviewSchema>;
export type Selected = NonNullable<Plan["selected"]>;

const EFFECT_ALIASES: Record<string, string> = { fur: "fur_stroke", glass: "glass_bead_drag", fabric: "fabric_pull" };

/** Builds the page configuration from what the model chose. Null when it does not validate. */
export function toMotionConfig(selection: Selected): MotionConfig | null {
  const effect = EFFECT_ALIASES[selection.effect_id] ?? selection.effect_id;
  return readMotionConfig({
    version: MOTION_VERSION,
    effect,
    region: selection.region,
    anchor: selection.hotspot.anchor,
    hint: selection.hotspot.hint,
    ...selection.params,
  });
}

/** The first JSON object in a reply, tolerating a code fence or a sentence around it. */
export function extractJsonObject(reply: string): unknown {
  const start = reply.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let index = start; index < reply.length; index += 1) {
    const char = reply[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(reply.slice(start, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
