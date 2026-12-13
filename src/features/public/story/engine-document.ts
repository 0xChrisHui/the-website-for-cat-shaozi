import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dateRange, type EngineData } from "./engine-data";
import type { StoryData } from "./model";

const escapeAttribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
/** JSON for a script element: nothing in it can close the tag or open a comment. */
const scriptJson = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll("&", "\\u0026");

export const engineTemplate = () => readFile(join(process.cwd(), "src/features/public/story/story-engine.html"), "utf8");

type Marker = "ENTRIES" | "PHOTOS" | "DATA" | "RANGE" | "COVER_PRELOAD" | "COVER_SOURCE" | "COVER_POSTER";

/** Fills the engine page with the published content. Every marker in the template is replaced, exactly once. */
export function renderEngineDocument(template: string, data: EngineData, story: StoryData): string {
  const cover = data.book[data.story.coverBookIndex]?.image ?? "";
  const url = escapeAttribute(cover);
  const values: Record<Marker, string> = {
    ENTRIES: scriptJson(data.entries),
    PHOTOS: scriptJson(data.book),
    DATA: scriptJson(data.story),
    RANGE: dateRange(story).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c),
    COVER_PRELOAD: url ? `<link rel="preload" as="image" fetchpriority="high" href="${url}">` : "",
    COVER_SOURCE: url ? `fetchpriority="high" src="${url}"` : "",
    COVER_POSTER: "",
  };
  return template.replace(/<!-- STORY_(ENTRIES|PHOTOS|DATA|RANGE|COVER_PRELOAD|COVER_SOURCE|COVER_POSTER) -->/g,
    (_marker, key: Marker) => values[key]);
}
