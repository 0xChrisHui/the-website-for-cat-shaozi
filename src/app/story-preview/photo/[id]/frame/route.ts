import { demoPhoto } from "@/features/public/story/demo-content";
import { frameForStory } from "@/features/public/story/frame";
import { diagnosticsEnabled } from "@/lib/env";

/** A sample photo, framed the way the story engine needs it. Not found in production. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const bytes = diagnosticsEnabled() ? await demoPhoto(id) : null;
  if (!bytes) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(await frameForStory(bytes)), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
