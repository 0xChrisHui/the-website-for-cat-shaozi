import { describe, expect, it } from "vitest";
import { scenePhotoIndices, storyDiaries, storyPhotos, storyTexture } from "./catalog";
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

  it("keeps all ten public photo chapters when their diary is absent", () => {
    const publicPhotos = scenePhotoIndices.map((slot, index) => {
      const photo = storyPhotos[slot];
      return {
        ...photo, kind: "photo" as const, currentVersionId: photo.originalVersion,
        localDate: index === 0 ? null : "2025-09-03", title: "Chapter photo " + (index + 1),
        publicMediaRef: "/api/media/photo-" + slot,
      };
    });
    const render = (items: typeof publicPhotos) => JSON.parse(
      renderStory(markup, items).match(/<script id="entries">(.+?)<\/script>/)?.[1] ?? "null"
    );

    const chapters = render(publicPhotos);
    expect(chapters.map((chapter: { visible: boolean }) => chapter.visible)).toEqual(Array(10).fill(true));
    expect(chapters.map((chapter: { photo: string }) => chapter.photo)).toEqual(publicPhotos.map((photo) => photo.publicMediaRef));
    expect(chapters[0]).toMatchObject({
      title: "Chapter photo 1", date: "", age: "", paragraphs: [], quote: [],
    });
    expect(chapters[1]).toMatchObject({ title: "Chapter photo 2", date: "2025-09-03" });
    expect(render(publicPhotos.slice(1))[0]).toMatchObject({ visible: false, photo: "", paragraphs: [] });
  });

  it("preloads the current public cover and embeds a poster only for its original photo", () => {
    const photo = storyPhotos[14];
    const media = "/api/media/cover";
    const cover = {
      ...photo, currentVersionId: photo.originalVersion, kind: "photo" as const,
      localDate: null, publicMediaRef: media, hasReplacement: false,
    };
    const poster = "UklGRjIAAABXRUJQVlA4ICYAAACQAQCdASoCAAIAAUAmJZACdLoAA5gA/u52f13i0o1/DlT6dtgAAA==";
    const template = '<!-- STORY_COVER_PRELOAD --><img <!-- STORY_COVER_SOURCE -->><!-- STORY_COVER_POSTER -->';
    const original = renderStory(template, [cover], poster);
    expect(original).toContain('<link rel="preload" as="image" fetchpriority="high" href="' + media + '">');
    expect(original).toContain('<img fetchpriority="high" src="' + media + '">');
    expect(original).toContain('src="data:image/webp;base64,' + poster + '"');

    for (const current of [
      { ...cover, hasReplacement: true },
      { ...cover, hasReplacement: undefined },
      { ...cover, currentVersionId: "new-version" },
    ]) {
      const html = renderStory(template, [current], poster);
      expect(html).toContain('src="' + media + '"');
      expect(html).not.toContain("data:image");
    }
    const fallback = { ...cover, ...storyPhotos[11], publicMediaRef: "/api/media/fallback" };
    expect(renderStory(template, [fallback], poster)).toContain('src="/api/media/fallback"');
    expect(renderStory(template, [fallback], poster)).not.toContain("data:image");
    expect(renderStory(template, [], poster)).toBe("<img >");
    expect(renderStory(template, [cover], '<script>')).not.toContain("data:image");
    expect(renderStory(template, [cover], poster.slice(0, -8))).not.toContain("data:image");
  });

  it("rejects texture paths outside the approved artwork catalog", () => {
    expect(storyTexture("photo-07-flap.jpg")?.key).toBe("memorial/story-textures/v1/07-flap");
    expect(storyTexture("photo-07-flap.webp")).toBeNull();
    expect(storyTexture("../photo-07-flap.jpg")).toBeNull();
    expect(storyTexture("photo-01-smooth.webp")).toBeNull();
  });
});
