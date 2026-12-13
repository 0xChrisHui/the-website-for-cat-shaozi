import "server-only";

import { readPublishedView } from "@/features/public/timeline";
import { SITE_IDENTITY } from "@/features/public/site-identity";
import { buildStoryData, type StoryData } from "./model";

const empty: StoryData = { chapters: [], album: [], cover: null };

/**
 * Everything public, grouped into chapters. A read failure shows the empty state, never anything else.
 * Photos and diaries come from the same published view as the album, so the two never disagree.
 */
export async function readStoryData(): Promise<StoryData> {
  try {
    const { items } = await readPublishedView();
    return buildStoryData(items, { altFallback: `${SITE_IDENTITY.catName}的照片` });
  } catch {
    return empty;
  }
}
