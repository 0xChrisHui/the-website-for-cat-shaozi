import { CAT_NAMES } from "@/features/public/site-identity";
import { parseDiary } from "@/features/public/diary/parse";
import type { MotionConfig } from "./motion-config";

/** The part of a published item the Story needs. Structural, so tests and the database read share it. */
export type StoryItem = Readonly<{
  itemId: string;
  currentVersionId: string;
  kind: "photo" | "diary";
  localDate: string | null;
  sortOrder: number;
  title?: string;
  caption?: string;
  publicMediaRef?: string;
  diaryText?: string;
  submissionId?: string;
  receivedAt?: string;
  albumOnly?: boolean;
}>;

export type StoryPhoto = Readonly<{
  key: string;
  /** The approved version this picture shows. The effect and its result belong to this version. */
  versionId: string;
  src: string;
  alt: string;
  title: string | null;
  date: string | null;
  dateLabel: string | null;
  /** Present only when the interaction was made and accepted for this exact photo version. */
  motion: MotionConfig | null;
  albumDiary?: Readonly<{ title: string | null; paragraphs: readonly string[] }>;
}>;

export type StoryChapter = Readonly<{
  key: string;
  date: string | null;
  dateLabel: string | null;
  /** Shown as the chapter heading when present. */
  title: string | null;
  /** Accessible heading when there is no visible title. */
  label: string;
  paragraphs: readonly string[];
  photos: readonly StoryPhoto[];
}>;

export type StoryData = Readonly<{
  chapters: readonly StoryChapter[];
  /** Every public photo, newest first, for the album. */
  album: readonly StoryPhoto[];
  cover: StoryPhoto | null;
}>;

export function dateLabel(date: string | null): string | null {
  const match = date ? /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(date) : null;
  return match ? `${Number(match[1])}年${Number(match[2])}月${Number(match[3])}日` : null;
}

/** Diary text as readers see it: no cat-name line, no date prefix, one paragraph per blank-line block. */
export function diaryParagraphs(text: string | undefined, catNames: readonly string[] = CAT_NAMES): string[] {
  if (!text?.trim()) return [];
  return parseDiary(text, catNames).body.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
}

function photoOf(item: StoryItem, fallbackAlt: string, motion: MotionConfig | null): StoryPhoto | null {
  if (item.kind !== "photo" || !item.publicMediaRef) return null;
  const title = item.title?.trim() || null;
  return {
    key: item.itemId,
    versionId: item.currentVersionId,
    src: item.publicMediaRef,
    alt: title ?? item.caption?.trim() ?? fallbackAlt,
    title,
    date: item.localDate,
    dateLabel: dateLabel(item.localDate),
    motion,
  };
}

/** Oldest first. A missing date goes after the dated ones, then by arrival. */
function byChapterOrder(a: { date: string | null; received: string }, b: { date: string | null; received: string }) {
  if (a.date !== b.date) {
    if (a.date === null) return 1;
    if (b.date === null) return -1;
    return a.date < b.date ? -1 : 1;
  }
  return a.received < b.received ? -1 : a.received > b.received ? 1 : 0;
}

/**
 * Builds the Story from published items. One submission is one chapter, so two submissions of the same day
 * never share photos. A chapter needs a diary or a photo to exist. Pure and deterministic.
 */
export function buildStoryData(
  items: readonly StoryItem[],
  options: {
    altFallback: string;
    catNames?: readonly string[];
    motion?: ReadonlyMap<string, MotionConfig>;
    /**
     * Versions whose interaction is finished, as an effect or as the original. A chapter joins the Story only when
     * every one of its photos is ready. The album never waits. Omit it and everything is ready.
     */
    storyReady?: ReadonlySet<string>;
  },
): StoryData {
  const groups = new Map<string, StoryItem[]>();
  for (const item of items) {
    const key = item.submissionId ?? item.itemId;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  const built = [...groups.entries()].flatMap(([key, group]) => {
    const albumOnly = group.some((item) => item.albumOnly);
    const ordered = [...group].sort((a, b) => a.sortOrder - b.sortOrder);
    const diaries = ordered.filter((item) => item.kind === "diary");
    const photos = ordered.flatMap((item) =>
      photoOf(item, options.altFallback, albumOnly ? null : options.motion?.get(item.currentVersionId) ?? null) ?? []);
    const paragraphs = diaries.flatMap((item) => diaryParagraphs(item.diaryText, options.catNames));
    if (!paragraphs.length && !photos.length) return [];
    const date = diaries.find((item) => item.localDate)?.localDate ?? ordered.find((item) => item.localDate)?.localDate ?? null;
    const title = diaries.map((item) => item.title?.trim()).find(Boolean) ?? null;
    const received = ordered.map((item) => item.receivedAt ?? "").sort()[0] ?? "";
    const chapter: StoryChapter = {
      key,
      date,
      dateLabel: dateLabel(date),
      title,
      label: title ?? photos[0]?.title ?? dateLabel(date) ?? options.altFallback,
      paragraphs,
      photos,
    };
    return [{ chapter, date, received, albumOnly }];
  }).sort(byChapterOrder);

  // A chapter without a photo is not shown in the Story. Its diary stays in the album only if it has photos there.
  const everyChapter = built.filter(({ albumOnly, chapter }) => !albumOnly && chapter.photos.length > 0).map(({ chapter }) => chapter);
  const album = [...built].reverse().flatMap(({ chapter, albumOnly }) => {
    if (!albumOnly || !chapter.paragraphs.length) return chapter.photos;
    const albumDiary = { title: chapter.title, paragraphs: chapter.paragraphs };
    return chapter.photos.map((photo) => ({ ...photo, albumDiary }));
  });
  const ready = options.storyReady;
  const chapters = ready ? everyChapter.filter((chapter) => chapter.photos.every((photo) => ready.has(photo.versionId))) : everyChapter;
  const cover = [...chapters].reverse().flatMap((chapter) => chapter.photos)[0] ?? null;
  return { chapters, album, cover };
}
