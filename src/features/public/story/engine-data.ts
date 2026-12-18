import type { StoryChapter, StoryData, StoryPhoto } from "./model";

/**
 * Turns the published content into what the story engine (`story-engine.html`) reads. The engine was designed
 * around a fixed set of photos. Everything it used to hard-code per photo is produced here, one entry per chapter,
 * so the same design carries any number of chapters, each with its own photo.
 */

type Palette = Readonly<{ paper: string; wash: string; ink: string; quiet: string; edge: number }>;

/** The designer's own palettes, in rotation. The one dark scene is left out so the text stays easy to read. */
export const PALETTES: readonly Palette[] = [
  { paper: "e5e9e1", wash: "7d9999", ink: "263a33", quiet: "4d655c", edge: 0.24 },
  { paper: "e9e5d8", wash: "a89175", ink: "3d3229", quiet: "6b5749", edge: 0.11 },
  { paper: "eee8d7", wash: "b3a189", ink: "3e382b", quiet: "6b604c", edge: 0.25 },
  { paper: "e3e9df", wash: "6e9189", ink: "2b4138", quiet: "4c655a", edge: 0.95 },
  { paper: "eee8dc", wash: "af896b", ink: "432f25", quiet: "685549", edge: 0.13 },
  { paper: "e2e9e7", wash: "718f95", ink: "273c40", quiet: "50666d", edge: 0.04 },
  { paper: "eee9d7", wash: "bba46d", ink: "3d3724", quiet: "6c5c42", edge: 0.36 },
  { paper: "eee8dd", wash: "b39679", ink: "41352c", quiet: "6d5849", edge: 0.43 },
  { paper: "e7ebe0", wash: "8ca9a4", ink: "2a4137", quiet: "52685e", edge: 0.52 },
];

/** The album card shapes of the original design, in rotation. */
const CARD_RATIOS = [1.18, 0.96, 1.25, 1.07, 1.3, 1.02, 1.44, 0.92] as const;

const LEFT_FRAME = [0.28, 0.07, 0.74, 0.86] as const;
const RIGHT_FRAME = [-0.015, 0.07, 0.73, 0.85] as const;
/** Where the engine places the photograph inside the scene, and the area it must never cover. */
const PLACEMENT = { frame: [0.255, -0.02, 0.79, 1.05], focus: [0.5, 0.5], portrait: 1.2, keep: [[0.3, 0.3, 0.4, 0.4]] } as const;

export type EngineEntry = Readonly<{
  id: number;
  /** The lead photo's id. Words left on this chapter are filed under it, so they stay when chapters are added. */
  key: string;
  visible: true;
  age: string;
  side: "left" | "right";
  frame: readonly number[];
  focus: readonly number[];
  paper: string;
  wash: string;
  ink: string;
  quiet: string;
  edge: number;
  rain: 0;
  title: string;
  date: string;
  photo: string;
  alt: string;
  paragraphs: readonly string[];
  quote: readonly string[];
  postscript: "";
}>;

export type EngineBookPhoto = Readonly<{
  /** The photo's id. Words left in the album are filed under it, so they stay when photos are added. */
  key: string;
  image: string; date: string; title: string; motion: boolean; albumDiary?: StoryPhoto["albumDiary"];
}>;

export type EngineStory = Readonly<{
  framing: readonly unknown[];
  shots: readonly unknown[];
  timings: readonly unknown[];
  regions: Readonly<Record<string, readonly string[]>>;
  settings: Readonly<Record<string, unknown>>;
  frameOrder: readonly number[];
  photoLayouts: readonly { diary: number | null; ratio: number; x: number }[];
  albumOrder: readonly number[];
  coverBookIndex: number;
  /** The id of the photo on the cover, for the same reason. */
  coverKey: string;
}>;

export type EngineData = Readonly<{ entries: readonly EngineEntry[]; book: readonly EngineBookPhoto[]; story: EngineStory }>;

/** The engine shows every photo at one fixed size, so each is served already framed to it. */
// 带查询串的照片地址（版本、替换图）要把 /frame 放在路径后面，不能拼进查询串。
export const frameUrl = (photo: StoryPhoto) => {
  const at = photo.src.indexOf("?");
  return at < 0 ? photo.src + "/frame" : photo.src.slice(0, at) + "/frame" + photo.src.slice(at);
};

/** Two short lines taken from the writing, shown large between chapters. */
export function excerpt(paragraphs: readonly string[]): string[] {
  const last = paragraphs.at(-1)?.split(/(?<=[。！？])/u).filter(Boolean).at(-2) || paragraphs[0] || "";
  const firstBreak = last.search(/[，。！？；]/u);
  const cut = firstBreak >= 8 && firstBreak < 25 ? firstBreak + 1 : 23;
  return [last.slice(0, cut), last.slice(cut, cut + 28)].filter(Boolean);
}

/** A random photo position out of `count`, never `avoid` unless it is the only one. */
function pickCover(count: number, avoid: number, random: () => number): number {
  const choices = Array.from({ length: count }, (_, index) => index).filter((index) => index !== avoid);
  if (!choices.length) return count - 1;
  return choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))] as number;
}

function entryFor(chapter: StoryChapter, id: number, leadBookIndex: number, book: readonly EngineBookPhoto[], lead: StoryPhoto | undefined): EngineEntry {
  const palette = PALETTES[id % PALETTES.length] as Palette;
  const side = id % 2 === 0 ? "left" : "right";
  return {
    id, key: lead?.key ?? "", visible: true, age: "", side, frame: side === "left" ? LEFT_FRAME : RIGHT_FRAME,
    focus: PLACEMENT.focus, ...palette, rain: 0,
    title: chapter.title ?? lead?.title ?? chapter.dateLabel ?? chapter.label,
    date: chapter.date ?? "",
    photo: leadBookIndex >= 0 ? (book[leadBookIndex]?.image ?? "") : "",
    alt: lead?.alt ?? chapter.label,
    paragraphs: chapter.paragraphs, quote: excerpt(chapter.paragraphs), postscript: "",
  };
}

/**
 * Builds the engine's data from the Story. Returns null when there is nothing the engine can show, which is the
 * case without at least one chapter and one photo. The caller then falls back to the plain page.
 *
 * The cover is one of the Story's photos. With `random` (a function returning [0, 1), like Math.random) it is picked
 * at that draw, so each visit can open on a different photo. Without it the cover is the newest photo. The first
 * chapter's own photo is never the pick when there is another, so the first scroll always changes the picture.
 */
export function buildEngineData(data: StoryData, random?: () => number): EngineData | null {
  const storyPhotos = data.chapters.flatMap((chapter, index) =>
    chapter.photos.map((photo) => ({ photo, chapter: index })));
  if (!storyPhotos.length) return null;

  const storyKeys = new Set(storyPhotos.map(({ photo }) => photo.key));
  const photos = [...storyPhotos, ...data.album.filter((photo) => !storyKeys.has(photo.key))
    .map((photo) => ({ photo, chapter: null }))];
  const book: EngineBookPhoto[] = photos.map(({ photo }) => ({
    key: photo.key, image: frameUrl(photo), date: photo.date ?? "", title: photo.title ?? photo.alt, motion: Boolean(photo.motion),
    ...(photo.albumDiary && { albumDiary: photo.albumDiary }),
  }));
  const leadIndex = data.chapters.map((_, index) => storyPhotos.findIndex((entry) => entry.chapter === index));
  const coverBookIndex = random ? pickCover(storyPhotos.length, leadIndex[0] ?? -1, random) : storyPhotos.length - 1;
  const entries = data.chapters.map((chapter, id) => entryFor(chapter, id, leadIndex[id] ?? -1, book, chapter.photos[0]));
  const bookIndex = new Map(photos.map(({ photo }, index) => [photo.key, index] as const));

  const count = entries.length;
  const story: EngineStory = {
    framing: entries.map(() => PLACEMENT),
    shots: Array.from({ length: count + 1 }, (_, index) => ({
      subject: [0.5, 0.5, 0.38, 0.38], camera: [index % 2 ? -0.006 : 0.006, 0.003, 0.02], wash: index % 4,
    })),
    timings: Array.from({ length: count + 1 }, (_, index) =>
      index === 0 ? { duration: 0.86, cut: [0.28, 0.97] }
        : index === count ? { duration: 0.86, cut: [1, 1] }
          : { duration: 0.92, cut: [0.33, 0.98] }),
    regions: {},
    settings: {},
    // One book position per chapter, then the two extra views the engine keeps (an unused weather view and the cover).
    frameOrder: [...leadIndex.map((index) => (index >= 0 ? index : coverBookIndex)), coverBookIndex, coverBookIndex],
    // Which chapter each photo belongs to, and the album card shape. The shapes rotate through the designer's own.
    photoLayouts: photos.map(({ chapter }, index) => ({ diary: chapter, ratio: CARD_RATIOS[index % CARD_RATIOS.length] as number, x: 50 })),
    albumOrder: [...data.album].reverse().flatMap(({ key }) => bookIndex.get(key) ?? []),
    coverBookIndex,
    coverKey: photos[coverBookIndex]?.photo.key ?? "",
  };
  return { entries, book, story };
}

/** "2026.12.09 至 2026.12.11", a single date when there is one, nothing when there is none. */
export function dateRange(data: StoryData): string {
  const dates = data.chapters.flatMap((chapter) => (chapter.date ? [chapter.date] : [])).sort();
  const first = dates[0];
  const last = dates.at(-1);
  if (!first || !last) return "";
  const show = (date: string) => date.replaceAll("-", ".");
  return first === last ? show(first) : `${show(first)} 至 ${show(last)}`;
}
