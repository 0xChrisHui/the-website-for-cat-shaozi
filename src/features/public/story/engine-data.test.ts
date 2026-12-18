import { describe, expect, it } from "vitest";
import { PALETTES, buildEngineData, dateRange, excerpt, frameUrl } from "./engine-data";
import { renderEngineDocument } from "./engine-document";
import { buildStoryData, type StoryItem } from "./model";

const OPTIONS = { altFallback: "猫的照片", catNames: ["团子"] };
let n = 0;
const photo = (sub: string, date: string | null, over: Partial<StoryItem> = {}): StoryItem => {
  n += 1;
  return { itemId: `p${n}`, currentVersionId: `pv${n}`, kind: "photo", localDate: date, sortOrder: 1, submissionId: sub, publicMediaRef: `/api/media/p${n}`, ...over };
};
const diary = (sub: string, date: string | null, text: string, over: Partial<StoryItem> = {}): StoryItem => {
  n += 1;
  return { itemId: `d${n}`, currentVersionId: `dv${n}`, kind: "diary", localDate: date, sortOrder: 0, submissionId: sub, diaryText: text, ...over };
};
const build = (items: StoryItem[]) => buildEngineData(buildStoryData(items, OPTIONS));
const three = () => [
  diary("a", "2026-12-09", "团子在吃小罐头。吃得很认真。"), photo("a", "2026-12-09", { title: "吃罐头" }),
  diary("b", "2026-12-10", "团子在床上。"), photo("b", "2026-12-10"),
  diary("c", "2026-12-11", "房间很暖和，它睡了一个下午。"), photo("c", "2026-12-11"),
];

describe("buildEngineData", () => {
  it("files each chapter and the cover under photo ids, so a new chapter never moves anyone's words", () => {
    const items = three();
    const before = build(items)!;
    expect(before.entries.map((entry) => entry.key)).toEqual(
      items.filter((item) => item.kind === "photo").map((item) => item.itemId));
    expect(before.story.coverKey).toBe(before.entries[2]!.key);

    // A chapter dated before all others shifts every position, but not the ids.
    const early = [diary("z", "2026-12-01", "更早的一天。"), photo("z", "2026-12-01")];
    const after = build([...items, ...early])!;
    expect(after.entries.map((entry) => entry.id)).toEqual([0, 1, 2, 3]);
    expect(after.entries.slice(1).map((entry) => entry.key)).toEqual(before.entries.map((entry) => entry.key));
    expect(after.story.coverKey).toBe(before.story.coverKey);
  });

  it("needs a chapter and a photo, otherwise the engine has nothing to show", () => {
    expect(build([])).toBeNull();
    expect(build([diary("a", "2026-12-09", "只有日记")])).toBeNull();
    expect(build([photo("a", null)])).not.toBeNull();
  });

  it("makes one entry per chapter with sequential ids, and one book photo per photo", () => {
    const data = build(three())!;
    expect(data.entries.map((entry) => entry.id)).toEqual([0, 1, 2]);
    expect(data.book).toHaveLength(3);
    expect(data.entries.every((entry) => entry.visible)).toBe(true);
  });

  it("puts album submissions in the album only, even when they carry diary text", () => {
    const chapterPhoto = photo("story", "2026-12-09");
    const albumPhoto = photo("album", "2026-12-10", { albumOnly: true });
    const albumDiary = diary("album", "2026-12-10", "只在相册读到的正文", { title: "相册日记" });
    const items = [chapterPhoto, albumPhoto, albumDiary];
    const data = buildStoryData(items, OPTIONS);
    expect(data.chapters.map((chapter) => chapter.key)).toEqual(["story"]);
    expect(data.cover?.key).toBe(chapterPhoto.itemId);
    expect(data.album.map((entry) => entry.key)).toEqual([albumPhoto.itemId, chapterPhoto.itemId]);

    const engine = buildEngineData(data)!;
    expect(engine.entries).toHaveLength(1);
    expect(engine.book.map((entry) => entry.image)).toEqual([
      chapterPhoto.publicMediaRef + "/frame", albumPhoto.publicMediaRef + "/frame",
    ]);
    expect(engine.story.photoLayouts.map(({ diary }) => diary)).toEqual([0, null]);
    expect(engine.story.frameOrder).toEqual([0, 0, 0]);
    expect(engine.story.coverBookIndex).toBe(0);
    expect(JSON.stringify(engine.entries)).not.toContain(albumDiary.diaryText);
    expect(engine.book[1]?.albumDiary).toEqual({ title: "相册日记", paragraphs: [albumDiary.diaryText] });

    const albumAlone = buildStoryData([albumPhoto, albumDiary], OPTIONS);
    expect(albumAlone.chapters).toEqual([]);
    expect(albumAlone.cover).toBeNull();
    expect(albumAlone.album).toHaveLength(1);
    expect(albumAlone.album[0]?.albumDiary?.paragraphs).toEqual([albumDiary.diaryText]);
    expect(buildEngineData(albumAlone)).toBeNull();
  });

  it("serves every photo framed for the engine", () => {
    const data = build(three())!;
    expect(data.book.every((entry) => /^\/api\/media\/p\d+\/frame$/.test(entry.image))).toBe(true);
    expect(frameUrl({ src: "/api/media/x" } as never)).toBe("/api/media/x/frame");
    expect(frameUrl({ src: "/api/media/x?v=1&r=original" } as never)).toBe("/api/media/x/frame?v=1&r=original");
  });

  it("keeps every per-photo table the engine reads the size it expects, for any number of chapters", () => {
    for (const count of [1, 2, 3, 7, 25]) {
      const items = Array.from({ length: count }, (_, index) => [diary(`s${index}`, `2026-12-${String(index + 1).padStart(2, "0")}`, `第${index}天，很安静。`), photo(`s${index}`, `2026-12-${String(index + 1).padStart(2, "0")}`)]).flat();
      const { entries, book, story } = build(items)!;
      expect(entries).toHaveLength(count);
      expect(story.framing).toHaveLength(count);
      expect(story.shots).toHaveLength(count + 1);
      expect(story.timings).toHaveLength(count + 1);
      expect(story.frameOrder).toHaveLength(count + 2);
      expect(story.photoLayouts).toHaveLength(book.length);
      for (const index of story.frameOrder) {
        expect(index).toBeGreaterThanOrEqual(0);
        expect(index).toBeLessThan(book.length);
      }
      expect(story.coverBookIndex).toBe(book.length - 1);
    }
  });

  it("gives every book photo its id, so album words stay with the photo when photos are added", () => {
    const items = three();
    const before = build(items)!;
    expect(before.book.map((photo) => photo.key)).toEqual(items.filter((item) => item.kind === "photo").map((item) => item.itemId));
    const after = build([...items, photo("z", "2026-12-01")])!;
    expect(after.book.map((photo) => photo.key)).toEqual(expect.arrayContaining(before.book.map((photo) => photo.key)));
    expect(new Set(after.book.map((photo) => photo.key)).size).toBe(after.book.length);
  });

  it("opens on a random Story photo, never the first chapter's own, and defaults to the newest", () => {
    const items = Array.from({ length: 5 }, (_, i) => [diary(`r${i}`, `2026-12-0${i + 1}`, `第${i}天。`), photo(`r${i}`, `2026-12-0${i + 1}`)]).flat();
    expect(build(items)!.story.coverBookIndex).toBe(4);
    const story = buildStoryData(items, OPTIONS);
    const seen = new Set<number>();
    for (let step = 0; step < 100; step += 1) {
      const data = buildEngineData(story, () => step / 100)!;
      seen.add(data.story.coverBookIndex);
      expect(data.story.coverBookIndex).not.toBe(0);
      expect(data.story.frameOrder.slice(-2)).toEqual([data.story.coverBookIndex, data.story.coverBookIndex]);
      expect(data.story.coverKey).toBe(story.chapters.flatMap((chapter) => chapter.photos)[data.story.coverBookIndex]!.key);
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4]);
    // A draw of almost 1 must stay in range, and a single photo has no other choice.
    expect(buildEngineData(story, () => 0.999999)!.story.coverBookIndex).toBe(4);
    const single = buildStoryData([diary("o", "2026-12-09", "一天。"), photo("o", "2026-12-09")], OPTIONS);
    expect(buildEngineData(single, Math.random)!.story.coverBookIndex).toBe(0);
  });

  it("ends the last timing with the final cut and starts with the cover", () => {
    const { story } = build(three())!;
    expect(story.timings.at(-1)).toMatchObject({ cut: [1, 1] });
    expect(story.timings[0]).toMatchObject({ duration: 0.86 });
  });

  it("alternates the side of the text and rotates the designer's palettes", () => {
    const data = build(Array.from({ length: PALETTES.length + 2 }, (_, i) => [diary(`s${i}`, null, `第${i}天。`), photo(`s${i}`, null)]).flat())!;
    expect(data.entries.slice(0, 4).map((entry) => entry.side)).toEqual(["left", "right", "left", "right"]);
    expect(data.entries[PALETTES.length]?.paper).toBe(data.entries[0]?.paper);
    expect(PALETTES.every((palette) => !/^[0-3]/.test(palette.paper))).toBe(true);
  });

  it("leaves a chapter without a photo out of the engine, and shows no stale label", () => {
    const { entries, story } = build([photo("a", "2026-12-09"), diary("b", "2026-12-10", "只有日记。")])!;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.photo).not.toBe("");
    expect(story.frameOrder[1]).toBe(story.coverBookIndex);
    expect(entries.every((entry) => entry.age === "")).toBe(true);
  });

  it("uses the chapter's own title, then its photo title, then its date", () => {
    const { entries } = build([
      diary("a", "2026-12-09", "写了点东西。", { title: "日记标题" }), photo("a", "2026-12-09", { title: "照片名" }),
      diary("b", "2026-12-10", "没有标题。"), photo("b", "2026-12-10", { title: "另一张" }),
      photo("c", "2026-12-11"),
    ])!;
    expect(entries.map((entry) => entry.title)).toEqual(["日记标题", "另一张", "2026年12月11日"]);
  });

  it("never carries the demo cat", () => {
    expect(JSON.stringify(build(three()))).not.toMatch(/布丁|buding/i);
  });
});

describe("dateRange", () => {
  const data = (dates: (string | null)[]) => buildStoryData(dates.map((date, i) => photo(`s${i}`, date)), OPTIONS);
  it("spans the first and last dated chapter, collapses a single day, and is empty without dates", () => {
    expect(dateRange(data(["2026-12-11", "2026-12-09", "2026-12-10"]))).toBe("2026.12.09 至 2026.12.11");
    expect(dateRange(data(["2026-12-09", "2026-12-09"]))).toBe("2026.12.09");
    expect(dateRange(data([null]))).toBe("");
  });
});

describe("excerpt", () => {
  it("takes two short lines from the writing", () => {
    const [first, second] = excerpt(["今天天气很好。团子在窗边晒太阳，一直晒到傍晚才肯下来，真是个爱晒太阳的小家伙。"]);
    expect(first).toBeTruthy();
    expect(first!.length).toBeLessThanOrEqual(25);
    expect(second === undefined || second.length <= 28).toBe(true);
  });
  it("returns nothing for no text", () => {
    expect(excerpt([])).toEqual([]);
  });
});

describe("renderEngineDocument", () => {
  const template = "<title>x</title><p><!-- STORY_RANGE --></p><link><!-- STORY_COVER_PRELOAD --><img <!-- STORY_COVER_SOURCE -->>"
    + '<script type="application/json" id="all-photos"><!-- STORY_PHOTOS --></script>'
    + '<script type="application/json" id="entries"><!-- STORY_ENTRIES --></script>'
    + '<script type="application/json" id="story-data"><!-- STORY_DATA --></script><!-- STORY_COVER_POSTER -->';
  const story = buildStoryData(three(), OPTIONS);
  const html = renderEngineDocument(template, buildEngineData(story)!, story);

  it("replaces every marker", () => {
    expect(html).not.toMatch(/<!-- STORY_/);
    expect(html).toContain("2026.12.09 至 2026.12.11");
    expect(html).toContain('<link rel="preload" as="image" fetchpriority="high" href="/api/media/p');
  });

  it("keeps all three data islands valid JSON that cannot close their tag", () => {
    const hostile = buildStoryData([diary("a", "2026-12-09", "</script><!-- & --> 内容。", { title: "</script>" }), photo("a", "2026-12-09")], OPTIONS);
    const out = renderEngineDocument(template, buildEngineData(hostile)!, hostile);
    const islands = [...out.matchAll(/<script type="application\/json" id="([a-z-]+)">(.*?)<\/script>/g)];
    expect(islands.map((island) => island[1])).toEqual(["all-photos", "entries", "story-data"]);
    for (const island of islands) {
      expect(island[2]).not.toContain("<");
      expect(() => JSON.parse(island[2] as string)).not.toThrow();
    }
  });
});

describe("the engine template", () => {
  it("carries no trace of the demo cat, in text or in identifiers", async () => {
    const { engineTemplate } = await import("./engine-document");
    expect(await engineTemplate()).not.toMatch(/布丁|buding/i);
  });

  it("keeps a marker for every part of the content, each exactly once", async () => {
    const { engineTemplate } = await import("./engine-document");
    const template = await engineTemplate();
    for (const marker of ["ENTRIES", "PHOTOS", "DATA", "RANGE", "COVER_PRELOAD", "COVER_SOURCE", "COVER_POSTER"]) {
      expect(template.split(`<!-- STORY_${marker} -->`)).toHaveLength(2);
    }
  });
});
