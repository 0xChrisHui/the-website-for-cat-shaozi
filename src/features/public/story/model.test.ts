import { describe, expect, it } from "vitest";
import { buildStoryData, dateLabel, diaryParagraphs, type StoryItem } from "./model";

const OPTIONS = { altFallback: "猫的照片", catNames: ["团子"] };
let n = 0;
function item(over: Partial<StoryItem> & Pick<StoryItem, "kind">): StoryItem {
  n += 1;
  return { itemId: `item-${n}`, currentVersionId: `version-${n}`, localDate: null, sortOrder: 0, ...over };
}
const photo = (over: Partial<StoryItem> = {}) => item({ kind: "photo", publicMediaRef: `/api/media/p${n + 1}`, ...over });
const diary = (text: string, over: Partial<StoryItem> = {}) => item({ kind: "diary", diaryText: text, ...over });

describe("chapters", () => {
  it("makes one chapter per submission, so two stories of the same day never share photos", () => {
    const a = [diary("团子\n12月10日 在窗边", { submissionId: "a", localDate: "2026-12-10" }), photo({ submissionId: "a", localDate: "2026-12-10" })];
    const b = [diary("团子\n12月10日 在沙发上", { submissionId: "b", localDate: "2026-12-10" }), photo({ submissionId: "b", localDate: "2026-12-10" })];
    const { chapters } = buildStoryData([...a, ...b], OPTIONS);
    expect(chapters).toHaveLength(2);
    expect(chapters.map((chapter) => chapter.photos.length)).toEqual([1, 1]);
    expect(chapters.map((chapter) => chapter.paragraphs)).toEqual([["在窗边"], ["在沙发上"]]);
  });

  it("orders oldest first, undated last, then by arrival", () => {
    const items = [
      photo({ submissionId: "late", localDate: "2026-12-11", receivedAt: "2026-12-12T00:00:00Z" }),
      photo({ submissionId: "none-2", receivedAt: "2026-12-13T00:00:00Z" }),
      photo({ submissionId: "early", localDate: "2026-12-01", receivedAt: "2026-12-12T00:00:00Z" }),
      photo({ submissionId: "none-1", receivedAt: "2026-12-12T00:00:00Z" }),
    ];
    expect(buildStoryData(items, OPTIONS).chapters.map((chapter) => chapter.key)).toEqual(["early", "late", "none-1", "none-2"]);
  });

  it("shows the diary as readers should read it, without the name line and date prefix", () => {
    const { chapters } = buildStoryData([diary("团子\n12月10日 团子在床上\n\n后来又睡着了", { submissionId: "a" })], OPTIONS);
    expect(chapters[0]?.paragraphs).toEqual(["团子在床上", "后来又睡着了"]);
  });

  it("keeps a photo-only chapter, and drops a chapter with nothing to show", () => {
    const { chapters } = buildStoryData([
      photo({ submissionId: "photo-only" }),
      diary("12月10日", { submissionId: "date-only" }),
      item({ kind: "photo", submissionId: "no-media" }),
    ], OPTIONS);
    expect(chapters.map((chapter) => chapter.key)).toEqual(["photo-only"]);
    expect(chapters[0]?.paragraphs).toEqual([]);
  });

  it("keeps a diary-only chapter with its date", () => {
    const { chapters } = buildStoryData([diary("今天很安静", { submissionId: "a", localDate: "2026-12-10" })], OPTIONS);
    expect(chapters[0]).toMatchObject({ date: "2026-12-10", dateLabel: "2026年12月10日", title: null, label: "2026年12月10日" });
  });

  it("uses the diary title as heading and the photo title as its caption and alt text", () => {
    const { chapters } = buildStoryData([
      diary("团子把我的枕头占满了", { submissionId: "a", title: "枕头被占了" }),
      photo({ submissionId: "a", title: "占领枕头" }),
    ], OPTIONS);
    expect(chapters[0]).toMatchObject({ title: "枕头被占了", label: "枕头被占了" });
    expect(chapters[0]?.photos[0]).toMatchObject({ title: "占领枕头", alt: "占领枕头" });
  });

  it("falls back to a generic label and alt text when nothing else is known", () => {
    const { chapters } = buildStoryData([photo({ submissionId: "a" })], OPTIONS);
    expect(chapters[0]?.label).toBe("猫的照片");
    expect(chapters[0]?.photos[0]?.alt).toBe("猫的照片");
  });

  it("treats items without a submission as separate chapters", () => {
    expect(buildStoryData([photo(), photo()], OPTIONS).chapters).toHaveLength(2);
  });

  it("handles no items, and many", () => {
    expect(buildStoryData([], OPTIONS)).toEqual({ chapters: [], album: [], cover: null });
    const many = Array.from({ length: 25 }, (_, index) => photo({ submissionId: `s${index}`, localDate: `2026-12-${String(index + 1).padStart(2, "0")}` }));
    expect(buildStoryData(many, OPTIONS).chapters).toHaveLength(25);
  });
});

describe("album and cover", () => {
  it("lists every photo newest first and covers with the newest photo", () => {
    const old = photo({ submissionId: "old", localDate: "2026-01-01", publicMediaRef: "/api/media/old" });
    const recent = photo({ submissionId: "recent", localDate: "2026-12-01", publicMediaRef: "/api/media/recent" });
    const data = buildStoryData([old, recent], OPTIONS);
    expect(data.album.map((entry) => entry.src)).toEqual(["/api/media/recent", "/api/media/old"]);
    expect(data.cover?.src).toBe("/api/media/recent");
  });

  it("has no cover without photos", () => {
    expect(buildStoryData([diary("今天", { submissionId: "a" })], OPTIONS).cover).toBeNull();
  });
});

describe("helpers", () => {
  it("formats dates and rejects odd input", () => {
    expect(dateLabel("2026-12-01")).toBe("2026年12月1日");
    expect(dateLabel(null)).toBeNull();
    expect(dateLabel("12-01")).toBeNull();
  });

  it("returns no paragraphs for empty text", () => {
    expect(diaryParagraphs(undefined)).toEqual([]);
    expect(diaryParagraphs("   ")).toEqual([]);
  });
});

describe("the Story waits for its photos, the album does not", () => {
  const a = [photo({ submissionId: "a", localDate: "2026-12-01" }), diary("第一天", { submissionId: "a", localDate: "2026-12-01" })];
  const b = [photo({ submissionId: "b", localDate: "2026-12-02" }), diary("第二天", { submissionId: "b", localDate: "2026-12-02" })];
  const versionOf = (items: StoryItem[]) => items.find((entry) => entry.kind === "photo")!.currentVersionId;

  it("keeps a chapter out of the Story until every photo is ready, but still lists its photos in the album", () => {
    const data = buildStoryData([...a, ...b], { ...OPTIONS, storyReady: new Set([versionOf(a)]) });
    expect(data.chapters.map((chapter) => chapter.key)).toEqual(["a"]);
    expect(data.album).toHaveLength(2);
  });

  it("covers with the newest photo that is in the Story", () => {
    const data = buildStoryData([...a, ...b], { ...OPTIONS, storyReady: new Set([versionOf(a)]) });
    expect(data.cover?.versionId).toBe(versionOf(a));
  });

  it("needs every photo of a chapter, and lets a diary-only chapter through", () => {
    const two = [photo({ submissionId: "c" }), photo({ submissionId: "c" })];
    const only = diary("只有日记", { submissionId: "d" });
    const data = buildStoryData([...two, only], { ...OPTIONS, storyReady: new Set([two[0]!.currentVersionId]) });
    expect(data.chapters.map((chapter) => chapter.key)).toEqual(["d"]);
  });

  it("shows everything when no readiness is given, and nothing in the Story when none is ready", () => {
    expect(buildStoryData([...a, ...b], OPTIONS).chapters).toHaveLength(2);
    const none = buildStoryData([...a, ...b], { ...OPTIONS, storyReady: new Set() });
    expect(none.chapters).toHaveLength(0);
    expect(none.album).toHaveLength(2);
  });
});
