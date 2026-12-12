import { z } from "zod";

export const motionArea = z.strictObject({
  effect: z.enum(["fur", "water"]),
  x: z.number().min(0.08).max(0.92),
  y: z.number().min(0.08).max(0.92),
  rx: z.number().min(0.05).max(0.24),
  ry: z.number().min(0.05).max(0.24),
  angle: z.number().min(-180).max(180),
  hint: z.string().trim().min(1).max(12),
});

export const storyMotion = motionArea.extend({ digest: z.string().regex(/^[a-f0-9]{32}$/) });

export function storyEffectKey(versionId: string, digest: string) {
  return "memorial/story-shaozi/" + versionId + "/" + digest + ".webp";
}
