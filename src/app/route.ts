import { readPublishedView } from "@/features/public/timeline";
import { storyItemIds } from "@/features/public/story/catalog";
import { readStoryDocument } from "@/features/public/story/render";
import { readSiteEnv } from "@/lib/env";
import { readShaoziLaunch } from "@/lib/shaozi-submissions";
import { renderShaozi } from "@/features/public/story/shaozi";

export async function GET() {
  const launch = readShaoziLaunch();
  const { items } = await readPublishedView(undefined, false, launch ? undefined : storyItemIds).catch(() => ({ items: [] }));
  const poster = items.length ? readSiteEnv().STORY_COVER_POSTER_WEBP : undefined;
  return new Response(launch ? renderShaozi(items) : await readStoryDocument(items, poster), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
