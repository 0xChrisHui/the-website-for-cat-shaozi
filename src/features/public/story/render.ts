import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { scenePhotoIndices, storyDiaries, storyPhotos } from "./catalog";
import appearance from "./appearance.json";

type StoryItem = {
  itemId: string;
  currentVersionId: string;
  localDate: string | null;
  kind: "photo" | "diary";
  title?: string;
  publicMediaRef?: string;
  diaryText?: string;
  hasReplacement?: boolean;
};

const templateFile = join(process.cwd(), "src/features/public/story/buding-client-story.html");
const template = () => readFile(templateFile, "utf8");

function toScriptJson(data: unknown) {
  return JSON.stringify(data).replaceAll("<", "\\u003c").replaceAll("&", "\\u0026");
}

function excerpt(paragraphs: string[]) {
  const excerpt = paragraphs.at(-1)?.split(/(?<=[。！？])/).filter(Boolean).at(-2) || paragraphs[0] || "";
  const firstBreak = excerpt.search(/[，。！？；]/);
  const cut = firstBreak >= 8 && firstBreak < 25 ? firstBreak + 1 : 23;
  return [excerpt.slice(0, cut), excerpt.slice(cut, cut + 28)].filter(Boolean);
}

function coverPoster(base64: string | undefined) {
  if (!base64 || base64.length > 28_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return "";
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length < 20 || bytes.toString("ascii", 0, 4) !== "RIFF" ||
      bytes.toString("ascii", 8, 12) !== "WEBP" || bytes.readUInt32LE(4) + 8 !== bytes.length) return "";
  return '<img class="opening-poster" alt="" src="data:image/webp;base64,' + base64 + '">';
}

export function renderStory(document: string, items: StoryItem[], posterWebp?: string) {
  const available = new Map(items.map((item) => [item.itemId, item]));
  const book = storyPhotos.map(({ itemId, originalVersion }) => {
    const item = available.get(itemId);
    if (!item?.publicMediaRef || item.kind !== "photo") return { image: "", date: "", title: "", motion: false };
    return {
      image: item.publicMediaRef,
      date: item.localDate ?? "",
      title: item.title || "照片",
      motion: item.currentVersionId === originalVersion,
    };
  });
  const entries = storyDiaries.map((itemId, index) => {
    const scene = appearance[index];
    const photo = book[scenePhotoIndices[index] ?? -1];
    if (!scene || !photo) throw new Error('Story catalog and artwork do not align');
    const diary = available.get(itemId);
    const paragraphs = diary?.kind === "diary" ? (diary.diaryText ?? "").split(/\n\s*\n/).map((text) => text.trim()).filter(Boolean) : [];
    const hasDiary = paragraphs.length > 0;
    const date = hasDiary ? diary?.localDate ?? "" : photo.date;
    return {
      ...scene,
      visible: hasDiary || Boolean(photo.image),
      title: hasDiary ? diary?.title || "日记" : photo.title,
      date,
      age: date ? scene.age : "",
      photo: photo.image,
      alt: photo.title,
      paragraphs,
      quote: excerpt(paragraphs),
      postscript: index === 5 && paragraphs.some((text) => text.includes("站起来时腿已经麻了。")) ? "站起来时腿已经麻了。" : "",
    };
  });
  const cover = book[14]?.image ? book[14] : book.findLast((photo) => photo.image);
  const coverUrl = cover?.image.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const originalCover = available.get(storyPhotos[14].itemId);
  const markers = {
    ENTRIES: toScriptJson(entries),
    PHOTOS: toScriptJson(book),
    COVER_PRELOAD: coverUrl ? '<link rel="preload" as="image" fetchpriority="high" href="' + coverUrl + '">' : "",
    COVER_SOURCE: coverUrl ? 'fetchpriority="high" src="' + coverUrl + '"' : "",
    COVER_POSTER: cover?.motion && cover === book[14] && originalCover?.hasReplacement === false
      ? coverPoster(posterWebp)
      : "",
  };
  return document.replace(/<!-- STORY_(ENTRIES|PHOTOS|COVER_PRELOAD|COVER_SOURCE|COVER_POSTER) -->/g,
    (_marker, key: keyof typeof markers) => markers[key]);
}

export async function readStoryDocument(items: StoryItem[], posterWebp?: string) {
  return renderStory(await template(), items, posterWebp);
}
