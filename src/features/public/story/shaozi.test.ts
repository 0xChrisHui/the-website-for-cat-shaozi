import { describe, expect, it } from "vitest";
import type { PublicItem } from "../timeline";
import { renderShaozi } from "./shaozi";

const photo: PublicItem = {
  itemId: "00000000-0000-4000-8000-000000000010",
  currentVersionId: "00000000-0000-4000-8000-000000000011",
  submissionId: "00000000-0000-4000-8000-000000000012",
  localDate: null, kind: "photo", sortOrder: 0, publicMediaRef: "/api/media/photo",
};
const diary: PublicItem = {
  ...photo, itemId: "00000000-0000-4000-8000-000000000013",
  kind: "diary", sortOrder: 1, publicMediaRef: undefined, diaryText: "<script>日记</script>",
};

describe("Shaozi publication", () => {
  it("lists the photo in the album while the chapter waits", () => {
    const html = renderShaozi([photo, diary]);
    expect(html).toContain("/api/media/photo");
    expect(html).not.toContain("&lt;script&gt;日记");
  });

  it("publishes a completed static chapter with its original and untitled diary", () => {
    const html = renderShaozi([{ ...photo, storyReady: true }, diary]);
    expect(html).toContain("&lt;script&gt;日记&lt;/script&gt;");
    expect(html).not.toContain("<script>日记");
    expect(html.match(/src="\/api\/media\/photo"/g)).toHaveLength(2);
    expect(html).not.toContain('<button class="hotspot"');
    expect(html).not.toContain("<h2>");
  });

  it("includes diary-only chapters and uses a protected effects route for accepted motion", () => {
    expect(renderShaozi([diary])).toContain('class="chapter textual"');
    const html = renderShaozi([{ ...photo, storyReady: true, storyMotion: {
      effect: "fur", x: 0.45, y: 0.33, rx: 0.2, ry: 0.1, angle: 0, hint: "顺毛轻抚", digest: "0".repeat(32),
    } }]);
    expect(html).toContain("/story-texture/" + photo.itemId + ".webp");
    expect(html).toContain('aria-label="顺毛轻抚"');
  });
});
