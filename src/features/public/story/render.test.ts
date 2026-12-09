import { describe, expect, it } from "vitest";
import { storyDiaries, storyPhotos, storyTexture } from "./catalog";
import { renderStory } from "./render";

const markup = '<script id="entries"><!-- STORY_ENTRIES --></script><script id="photos"><!-- STORY_PHOTOS --></script>';

describe("the Buding story", () => {
  it("keeps the artwork slots and inserts only supplied public content", () => {
    const photo = storyPhotos[14];
    const doc = renderStory(markup, [
      { ...photo, currentVersionId: photo.originalVersion, kind: "photo", localDate: null, title: "Cover", publicMediaRef: "/api/media/cover" },
      { itemId: storyDiaries[9], currentVersionId: "diary", kind: "diary", localDate: null, title: "Two years",
        diaryText: "First paragraph.\n\n</script><script>Second paragraph</script>" },
    ]);
    const [chapters, photos] = Array.from(doc.matchAll(/<script id="\w+">(.+?)<\/script>/g), ([, data]) => JSON.parse(data ?? 'null'));
    expect(chapters).toHaveLength(10);
    expect(photos).toHaveLength(15);
    expect(chapters.filter((chapter: {visible: boolean}) => chapter.visible)).toHaveLength(1);
    expect(chapters[9].paragraphs).toHaveLength(2);
    expect(chapters[9].date).toBe("");
    expect(photos[0].image).toBe("");
    expect(photos[14]).toEqual({ image: "/api/media/cover", date: "", title: "Cover", motion: true });
    expect(doc).not.toContain("<script>Second paragraph");
  });

  it("rejects texture paths outside the approved artwork catalog", () => {
    expect(storyTexture("photo-07-flap.jpg")?.key).toBe("memorial/story-textures/v1/07-flap");
    expect(storyTexture("photo-07-flap.webp")).toBeNull();
    expect(storyTexture("../photo-07-flap.jpg")).toBeNull();
    expect(storyTexture("photo-01-smooth.webp")).toBeNull();
  });
});
