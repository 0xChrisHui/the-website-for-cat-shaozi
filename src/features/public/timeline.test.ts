import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPublishedTimeline, readPublishedView } from "./timeline";
import { readTimelineView } from "./sample-content";
import { readStoryData } from "./story/data";

vi.mock("server-only", () => ({}));
vi.mock("@/features/foundation/samples", () => ({ readPublicSample: async () => null }));
const { withWebsiteDb, queryRows } = vi.hoisted(() => ({
  withWebsiteDb: vi.fn((run: (db: object) => unknown) => run({})),
  queryRows: vi.fn(),
}));
vi.mock("@/lib/supabase/database", () => ({ withWebsiteDb, queryRows }));

const approved = {
  item_id: "00000000-0000-4000-8000-000000000001",
  current_version_id: "00000000-0000-4000-8000-000000000002",
  approved_version_id: "00000000-0000-4000-8000-000000000002",
  kind: "photo",
  local_date: "2026-11-25",
  position: 0,
  published: true,
  withdrawn_at: null,
  exclusion: "none",
  approval_public_view: true,
  rights_public_view: true,
  title: "公开标题",
  caption: "公开说明",
  diary_text: "照片条目上的意外文本",
  processed_media_ref: "private/processed",
  file_ref: { objectKey: "private/original" },
  sender_hash: "internal-sender",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CI", "false");
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("DATABASE_URL", "postgres://synthetic.invalid/postgres");
  vi.stubEnv("SUPABASE_PROJECT_REF", "synthetic");
  vi.stubEnv("EXPECTED_DATABASE_HOST", "synthetic.invalid");
});

afterEach(() => vi.unstubAllEnvs());

describe("public timeline", () => {
  it("projects approved display copy without internal references or sender fields", async () => {
    queryRows.mockResolvedValue([approved]);
    const items = await readPublishedTimeline();
    expect(items).toEqual([{
      itemId: approved.item_id,
      currentVersionId: approved.current_version_id,
      kind: "photo",
      localDate: approved.local_date,
      sortOrder: 0,
      title: approved.title,
      caption: approved.caption,
    }]);
    expect(JSON.stringify(items)).not.toMatch(/private\/|internal-sender|意外文本/);
  });

  it("omits an approved diary after the maintainer clears its text", async () => {
    queryRows.mockResolvedValue([{ ...approved, kind: "diary", diary_text: "" }]);
    expect(await readPublishedTimeline()).toEqual([]);
  });

  it("allows the current diary text", async () => {
    queryRows.mockResolvedValue([{ ...approved, kind: "diary", diary_text: "公开日记" }]);
    expect(await readPublishedTimeline()).toMatchObject([{ diaryText: "公开日记" }]);
  });

  it.each([
    { approval_public_view: false },
    { approved_version_id: "00000000-0000-4000-8000-000000000003" },
    { approved_version_id: null },
    { rights_public_view: null },
    { rights_public_view: false },
    { published: false },
    { withdrawn_at: "2026-11-25T00:00:00Z" },
    { exclusion: "explicit" },
    { exclusion: "ambiguous" },
  ])("omits rows with %o", async (change) => {
    queryRows.mockResolvedValue([{ ...approved, ...change }]);
    expect(await readPublishedTimeline()).toEqual([]);
  });

  it("requests a bounded stable order from the database and preserves it", async () => {
    const next = { ...approved, item_id: "00000000-0000-4000-8000-000000000003" };
    queryRows.mockResolvedValue([approved, next]);
    expect((await readPublishedTimeline()).map((item) => item.itemId)).toEqual([approved.item_id, next.item_id]);
    expect(queryRows).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringMatching(/order by v\.local_date desc nulls last, i\.position asc, s\.received_at asc, i\.id asc\s+limit \$2/),
      ["stage0-grok", 100],
    );
  });

  it("uses approval order for photos and resolves undated media through the same projection", async () => {
    const key = "memorial/display/" + approved.item_id + "/" + approved.current_version_id;
    queryRows.mockResolvedValue([{ ...approved, local_date: null, processed_media_ref: key }]);
    const photo = { itemId: approved.item_id, localDate: null,
      publicMediaRef: "/api/media/" + approved.item_id + "?v=" + approved.current_version_id + "&r=original" };
    expect((await readPublishedView(undefined, true)).items).toMatchObject([photo]);
    expect(queryRows).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("order by a.approved_at desc, i.id desc"),
      ["stage0-grok", 100]);
    expect((await readPublishedView(approved.item_id)).items).toMatchObject([photo]);
    expect(queryRows).toHaveBeenCalledWith(expect.anything(), expect.not.stringContaining("v.local_date is not null"),
      ["stage0-grok", 1, approved.item_id]);
  });

  it("changes the photo address when an approved replacement appears for the same version", async () => {
    const key = "memorial/display/" + approved.item_id + "/" + approved.current_version_id;
    const replacement = "00000000-0000-4000-8000-000000000099";
    queryRows.mockResolvedValue([{ ...approved, local_date: null, processed_media_ref: key, replacement_id: replacement, has_replacement: true }]);
    expect((await readPublishedView(undefined, true)).items).toMatchObject([{
      publicMediaRef: "/api/media/" + approved.item_id + "?v=" + approved.current_version_id + "&r=" + replacement,
    }]);
  });

  it("reads only the current public album diary for its photo and keeps it out of the Story in forced-static mode", async () => {
    vi.stubEnv("STORY_FORCE_STATIC", "1");
    const submission_id = "00000000-0000-4000-8000-000000000009";
    const album = { ...approved, submission_id, item_id: "00000000-0000-4000-8000-000000000010" };
    const publicDiary = { ...album, item_id: "00000000-0000-4000-8000-000000000011", kind: "diary", diary_text: "公开正文" };
    const withMedia = (row: typeof approved) => ({
      ...row, processed_media_ref: `memorial/display/${row.item_id}/${row.current_version_id}`,
    });
    queryRows.mockImplementation((_db, sql: string, params: unknown[]) => {
      if (sql.includes("and not s.album_only")) return [withMedia(approved)];
      if (sql.includes("and s.album_only") && sql.includes("and i.kind = 'photo'")) return [withMedia(album)];
      if (sql.includes("and s.album_only") && sql.includes("and i.kind = 'diary'")) {
        expect(sql).toContain("and s.id = any($3::uuid[])");
        expect(params).toEqual(["stage0-grok", null, [submission_id]]);
        return [publicDiary, { ...publicDiary, diary_text: "私有正文", rights_public_view: false }];
      }
      throw new Error("Unexpected projection");
    });
    const data = await readStoryData();
    expect(data.chapters.flatMap((chapter) => chapter.photos.map((photo) => photo.key))).toEqual([approved.item_id]);
    expect(data.cover?.key).toBe(approved.item_id);
    expect(data.album.map((photo) => photo.key)).toEqual(expect.arrayContaining([album.item_id, approved.item_id]));
    expect(data.album.find((photo) => photo.key === album.item_id)?.albumDiary?.paragraphs).toEqual(["公开正文"]);
    expect(JSON.stringify(data.chapters)).not.toContain("公开正文");
  });

  it.each([
    ["CI", "true"],
    ["VERCEL_ENV", undefined],
    ["DATABASE_URL", undefined],
  ])("stays offline when %s is %s", async (key, value) => {
    vi.stubEnv(key, value);
    expect(await readPublishedTimeline()).toEqual([]);
    expect(withWebsiteDb).not.toHaveBeenCalled();
  });
});

describe("public timeline fallback", () => {
  it("keeps the approved projection in Preview without supplementing it with examples", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic");
    vi.stubEnv("SAMPLE_SESSION_SECRET", "0".repeat(32));
    vi.stubEnv("MAINTAINER_UID", approved.item_id);
    queryRows.mockResolvedValue([approved, { ...approved, published: false, title: "私有草稿" }]);

    const view = await readTimelineView();
    expect(view.kind).toBe("published");
    expect(view.items).toMatchObject([{ title: approved.title }]);
  });

  it.each(["preview", "development"])("shows examples in %s when the projection is empty", async (environment) => {
    vi.stubEnv("VERCEL_ENV", environment);
    vi.stubEnv("CI", "true");
    expect(await readTimelineView()).toMatchObject({ kind: "sample" });
  });

  it.each(["production", undefined])("keeps the fallback empty in %s", async (environment) => {
    vi.stubEnv("VERCEL_ENV", environment);
    vi.stubEnv("CI", "true");
    expect(await readTimelineView()).toEqual({ kind: "published", items: [] });
  });
});
