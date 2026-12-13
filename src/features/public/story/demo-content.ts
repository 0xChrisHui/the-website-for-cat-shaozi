import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStoryData, type StoryData, type StoryItem } from "./model";

/** Synthetic chapters for the diagnostic page: public sample photos and invented diaries, never real content. */
const PHOTOS: Record<string, string> = { a: "sleep.webp", b: "nap.webp", c: "rest.webp" };

const item = (id: string, sub: string, kind: "photo" | "diary", date: string, extra: Partial<StoryItem>): StoryItem =>
  ({ itemId: id, currentVersionId: "v" + id, kind, localDate: date, sortOrder: kind === "diary" ? 0 : 1, submissionId: sub, ...extra });

export function demoStory(): StoryData {
  return buildStoryData([
    item("da", "a", "diary", "2026-12-09", { diaryText: "晚上团子在吃小罐头。这是一个日本的牌子，医生说对肾脏很好，所以每天都给它吃一点点。", title: "吃小罐头" }),
    item("a", "a", "photo", "2026-12-09", { publicMediaRef: "/story-preview/photo/a", title: "吃罐头" }),
    item("db", "b", "diary", "2026-12-10", { diaryText: "团子在床上找到了王座。" }),
    item("b", "b", "photo", "2026-12-10", { publicMediaRef: "/story-preview/photo/b", title: "床上的王座" }),
    item("dc", "c", "diary", "2026-12-11", { diaryText: "今天房间很暖和，它睡了一整个下午，连呼噜声都变得很轻。" }),
    item("c", "c", "photo", "2026-12-11", { publicMediaRef: "/story-preview/photo/c", title: "房间" }),
  ], { altFallback: "猫的照片", catNames: ["团子"] });
}

export async function demoPhoto(id: string): Promise<Uint8Array | null> {
  const file = PHOTOS[id];
  return file ? new Uint8Array(await readFile(join(process.cwd(), "src/features/public/photos", file))) : null;
}
