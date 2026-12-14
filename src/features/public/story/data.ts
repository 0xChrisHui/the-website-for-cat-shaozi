import "server-only";

import { readAlbumDiaries, readPublishedView } from "@/features/public/timeline";
import { SITE_IDENTITY } from "@/features/public/site-identity";
import { storyForcedStatic } from "@/lib/env";
import { queryRows, withWebsiteDb } from "@/lib/supabase/database";
import { buildStoryData, type StoryData } from "./model";
import { resolveStoryState, type MotionRowView } from "./story-state";

const empty: StoryData = { chapters: [], album: [], cover: null };

/** Finished results for these versions. Null when they cannot be read, so the site still works. */
async function readMotionRows(versionIds: readonly string[]): Promise<MotionRowView[] | null> {
  if (!versionIds.length) return [];
  try {
    return await withWebsiteDb((db) => queryRows<MotionRowView>(
      db,
      "select version_id, outcome, config from story_motion where stage = 'published' and version_id = any($1::uuid[])",
      [versionIds],
    ));
  } catch {
    return null;
  }
}

/**
 * Everything public, grouped into chapters. The album shows every public photo at once. A chapter joins the Story
 * when its photos have a result, an effect or the original. A read failure shows the empty state, never anything else.
 */
export async function readStoryData(): Promise<StoryData> {
  try {
    const [{ items, sample }, { items: albumItems }] = await Promise.all([
      readPublishedView(undefined, false, undefined, "story"),
      readPublishedView(undefined, true, undefined, "album-only"),
    ]);
    const albumSubmissions = new Set(albumItems.flatMap((item) => item.submissionId ?? []));
    const photoVersions = items.filter((item) => item.kind === "photo" && item.publicMediaRef).map((item) => item.currentVersionId);
    const [rows, albumDiaries] = await Promise.all([
      storyForcedStatic() || sample ? null : readMotionRows(photoVersions),
      readAlbumDiaries([...albumSubmissions]),
    ]);
    const state = resolveStoryState(items, rows, { forcedStatic: storyForcedStatic(), sample });
    return buildStoryData([...items, ...[...albumItems, ...albumDiaries].map((item) => ({ ...item, albumOnly: true }))], {
      altFallback: `${SITE_IDENTITY.catName}的照片`, motion: state.motion, storyReady: state.ready,
    });
  } catch {
    return empty;
  }
}
