import { readPublishedView } from "@/features/public/timeline";
import { storyItemIds } from "@/features/public/story/catalog";
import { readStoryDocument } from "@/features/public/story/render";

export async function GET() {
  const { items } = await readPublishedView(undefined, false, storyItemIds).catch(() => ({ items: [] }));
  return new Response(await readStoryDocument(items), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
