import "server-only";

import { renderStoryDocument } from "./document";
import { readStoryData } from "./data";

/** The home page. `src/app/route.ts` forwards here. */
export async function GET() {
  return new Response(renderStoryDocument(await readStoryData()), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
