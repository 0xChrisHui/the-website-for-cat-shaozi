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

export function renderStory(document: string, items: StoryItem[]) {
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
    return {
      ...scene,
      visible: paragraphs.length > 0,
      title: paragraphs.length ? diary?.title || "日记" : "",
      date: paragraphs.length ? diary?.localDate ?? "" : "",
      age: paragraphs.length && diary?.localDate ? scene.age : "",
      photo: photo.image,
      alt: photo.title,
      paragraphs,
      quote: excerpt(paragraphs),
      postscript: index === 5 && paragraphs.some((text) => text.includes("站起来时腿已经麻了。")) ? "站起来时腿已经麻了。" : "",
    };
  });
  return document.replace(/<!-- STORY_(ENTRIES|PHOTOS) -->/g, (_marker, key: string) => toScriptJson(key === "ENTRIES" ? entries : book));
}

export async function readStoryDocument(items: StoryItem[]) {
  return renderStory(await template(), items);
}
