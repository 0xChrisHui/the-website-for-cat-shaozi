import { buildEngineData } from "@/features/public/story/engine-data";
import { engineTemplate, renderEngineDocument } from "@/features/public/story/engine-document";
import { demoStory } from "@/features/public/story/demo-content";
import { diagnosticsEnabled } from "@/lib/env";

/** The scrolling story with invented content, so the design can be checked on a preview. Not found in production. */
export async function GET() {
  if (!diagnosticsEnabled()) return new Response(null, { status: 404 });
  const story = demoStory();
  const engine = buildEngineData(story, Math.random);
  if (!engine) return new Response(null, { status: 404 });
  return new Response(renderEngineDocument(await engineTemplate(), engine, story), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
