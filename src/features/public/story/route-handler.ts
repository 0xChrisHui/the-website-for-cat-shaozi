import "server-only";

import { renderStoryDocument } from "./document";
import { buildEngineData } from "./engine-data";
import { engineTemplate, renderEngineDocument } from "./engine-document";
import { readStoryData } from "./data";

/**
 * The home page. With at least one chapter and one photo it is the scrolling story. Without them there is
 * nothing for that design to show, so a plain page says so.
 */
export async function GET() {
  const data = await readStoryData();
  const engine = buildEngineData(data);
  const html = engine ? renderEngineDocument(await engineTemplate(), engine, data) : renderStoryDocument(data);
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
