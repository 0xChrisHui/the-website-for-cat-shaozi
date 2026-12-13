import { readMotionConfig, type MotionConfig } from "./motion-config";
import type { StoryItem } from "./model";

export type MotionRowView = Readonly<{ version_id: string; outcome: string | null; config: unknown }>;

export type StoryState = Readonly<{
  /** Effects to show, by version. Only validated configurations. */
  motion: ReadonlyMap<string, MotionConfig>;
  /** Versions whose interaction is finished. */
  ready: ReadonlySet<string>;
}>;

/**
 * Decides which photos are ready for the Story and which carry an effect.
 * - The emergency switch and Preview samples never wait, and show originals.
 * - If the results cannot be read at all (rows is null), nothing waits and no effect is shown, so the site keeps working.
 * - A photo whose picture was replaced shows the replacement as it is: the effect was made for the original.
 */
export function resolveStoryState(
  items: readonly (StoryItem & { hasReplacement?: boolean })[],
  rows: readonly MotionRowView[] | null,
  options: { forcedStatic: boolean; sample: boolean },
): StoryState {
  const photos = items.filter((item) => item.kind === "photo" && item.publicMediaRef);
  const everything = new Set(photos.map((item) => item.currentVersionId));
  if (options.forcedStatic || options.sample || rows === null) return { motion: new Map(), ready: everything };

  const byVersion = new Map(rows.map((row) => [row.version_id, row]));
  const motion = new Map<string, MotionConfig>();
  const ready = new Set<string>();
  for (const photo of photos) {
    if (photo.hasReplacement) {
      ready.add(photo.currentVersionId);
      continue;
    }
    const row = byVersion.get(photo.currentVersionId);
    if (!row) continue;
    ready.add(photo.currentVersionId);
    const config = row.outcome === "motion" ? readMotionConfig(row.config) : null;
    if (config) motion.set(photo.currentVersionId, config);
  }
  return { motion, ready };
}
