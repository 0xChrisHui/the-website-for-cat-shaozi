import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import IntakePage from "./page";
import IntakeDraftPage from "./[submissionId]/page";
import { readMaintainerDraft, readMaintainerQueue } from "@/features/intake/maintainer-queue";

const { readSample, readPublicSample, requireMaintainer, withWebsiteDb, queryRows } = vi.hoisted(() => ({
  readSample: vi.fn(),
  readPublicSample: vi.fn(),
  requireMaintainer: vi.fn(),
  withWebsiteDb: vi.fn((run: (db: object) => unknown) => run({})),
  queryRows: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/features/foundation/samples", () => ({ readSample, readPublicSample }));
vi.mock("@/lib/supabase/server", () => ({ requireMaintainer }));
vi.mock("@/lib/supabase/database", () => ({ withWebsiteDb, queryRows }));

beforeEach(() => {
  vi.clearAllMocks();
  readSample.mockResolvedValue(null);
  readPublicSample.mockResolvedValue(null);
  requireMaintainer.mockResolvedValue({ id: "synthetic-maintainer" });
  queryRows.mockResolvedValue([]);
  vi.stubEnv("CI", "false");
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("DATABASE_URL", "postgres://synthetic.invalid/postgres");
});

afterEach(() => vi.unstubAllEnvs());

it("redirects unauthorized requests to the existing login before accessing the database", async () => {
  requireMaintainer.mockResolvedValue(null);
  await expect(IntakePage({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({ digest: expect.stringContaining(";/maintain/login;") });
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it("isolates sample login from the real maintainer queue", async () => {
  readSample.mockResolvedValue({ runId: "synthetic-run" });
  expect(renderToStaticMarkup(await IntakePage({ searchParams: Promise.resolve({}) }))).toContain("投递样本");
  expect(requireMaintainer).not.toHaveBeenCalled();
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it("isolates public sample sessions even with a maintainer login", async () => {
  readPublicSample.mockResolvedValue({ runId: "synthetic-run" });
  expect(renderToStaticMarkup(await IntakePage({ searchParams: Promise.resolve({}) }))).toContain("暂无可查看的投稿数据");
  expect(requireMaintainer).not.toHaveBeenCalled();
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it("avoids database access in CI even if authorization is present", async () => {
  vi.stubEnv("CI", "true");
  vi.stubEnv("DATABASE_URL", undefined);
  expect(await readMaintainerQueue()).toEqual({ state: "unavailable" });
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it("queries only after authorization succeeds", async () => {
  let finishAuthorization!: (user: object) => void;
  requireMaintainer.mockReturnValue(new Promise((resolve) => { finishAuthorization = resolve; }));
  const queue = readMaintainerQueue();
  await vi.waitFor(() => expect(requireMaintainer).toHaveBeenCalled());
  expect(withWebsiteDb).not.toHaveBeenCalled();
  finishAuthorization({ id: "synthetic-maintainer" });
  expect(await queue).toEqual({ state: "ready", rows: [] });
  expect(withWebsiteDb).toHaveBeenCalledTimes(1);
});

it("requests one summary per pending real submission with a stable bounded order", async () => {
  const received_at = new Date("2026-11-25T02:00:00Z");
  queryRows.mockResolvedValue([
    { id: "second", received_at, status: "needs_attention", photo_count: 2, original_bytes: "21474836" },
    { id: "completed", received_at, status: "done", photo_count: 3, original_bytes: "31474836" },
    { id: "diary-only", received_at, status: "done", photo_count: 0, original_bytes: null },
    { id: "first", received_at, status: "queued", photo_count: 0, original_bytes: null },
  ]);

  expect(await readMaintainerQueue()).toMatchObject({
    state: "ready",
    rows: [
      { id: "second", status: "needs_attention", photo_count: 2, original_bytes: "21474836" },
      { id: "completed", status: "done", photo_count: 3, original_bytes: "31474836" },
      { id: "diary-only", status: "done", photo_count: 0, original_bytes: null },
      { id: "first", status: "queued", photo_count: 0, original_bytes: null },
    ],
  });

  expect(queryRows).toHaveBeenCalledWith(expect.anything(), expect.any(String), ["stage0-grok", 50]);
  const sql: string = queryRows.mock.lastCall?.[1] ?? "";
  expect(sql).toMatch(/j\.sample_run_id is null/);
  expect(sql).toMatch(/order by j\.created_at desc, j\.id desc\s+limit 1/);
  expect(sql).toMatch(/s\.source = \$1/);
  expect(sql).toMatch(/order by p\.received_at desc, p\.id desc\s+limit \$2/);
  expect(sql).toContain("p.status = 'done' and originals.reviewable_count > 0");
  expect(sql).toContain("i.withdrawn_at is null and i.exclusion = 'none'");
  expect(sql).toContain("not exists (select 1 from approvals");
  expect(sql).toMatch(/where i\.submission_id = p\.id/);
  expect(sql).toMatch(/i\.kind = 'diary' and v\.diary_text is not null/);
  expect(sql).toMatch(/v\.version = 1/);
  expect(sql).toMatch(/as photo_count/);
  expect(sql).toMatch(/order by p\.received_at desc, p\.id desc/);
  expect(sql).not.toMatch(/sender_hash|event_id/);
});

const submissionId = "050ac57a-ec5e-492d-815a-277f70c99481";

it("keeps persisted draft details behind maintainer login and sample isolation", async () => {
  requireMaintainer.mockResolvedValue(null);
  expect(await readMaintainerDraft(submissionId)).toEqual({ state: "signed-out" });
  requireMaintainer.mockResolvedValue({ id: "synthetic-maintainer" });
  readSample.mockResolvedValue({ runId: "synthetic-run" });
  expect(await readMaintainerDraft(submissionId)).toEqual({ state: "unavailable" });
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it("reads original and diary versions from one submission", async () => {
  const file = {
    objectKey: submissionId + "/0",
    sizeBytes: 4096,
    sha256: "a".repeat(64),
    mediaType: "image/heic",
  };
  const receipt = { received_at: new Date("2026-11-25T02:00:00Z"), status: "done", excluded: false };
  const diary = "合成日记\n请保留原句";
  queryRows.mockResolvedValue([
    { ...receipt, item_id: "photo", version_id: "photo-v1", kind: "photo", position: 0, file_ref: file },
    { ...receipt, item_id: "diary", version_id: "diary-v1", kind: "diary", position: 1, diary_text: diary },
  ]);
  expect(await readMaintainerDraft(submissionId)).toMatchObject({
    state: "ready",
    draft: { submissionId, items: [
      { kind: "photo", file, disposition: "pending" },
      { kind: "diary", diaryText: diary, disposition: "pending" },
    ] },
  });
  expect(queryRows).toHaveBeenCalledWith(expect.anything(), expect.any(String), ["stage0-grok", submissionId]);
});

it("rejects invalid draft IDs without querying and suppresses excluded diary text", async () => {
  expect(await readMaintainerDraft("invalid")).toEqual({ state: "missing" });
  expect(withWebsiteDb).not.toHaveBeenCalled();
  queryRows.mockResolvedValue([{
    received_at: new Date("2026-11-25T02:00:00Z"), status: "done", excluded: true,
    item_id: "diary", version_id: "diary-v1", kind: "diary", position: 1,
    diary_text: "excluded fixture text",
  }]);
  const result = await readMaintainerDraft(submissionId);
  expect(result).toMatchObject({ state: "ready", draft: { items: [{ disposition: "excluded" }] } });
  expect(result.state === "ready" && result.draft.items[0]?.diaryText).toBeUndefined();
});

it("redirects the authenticated legacy intake index to the workbench", async () => {
  await expect(IntakePage({ searchParams: Promise.resolve({ draft: "open" }) }))
    .rejects.toMatchObject({ digest: "NEXT_REDIRECT;replace;/maintain;307;" });
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it("redirects an authenticated legacy detail link to the selected workbench entry", async () => {
  await expect(IntakeDraftPage({ params: Promise.resolve({ submissionId }) }))
    .rejects.toMatchObject({ digest: `NEXT_REDIRECT;replace;/maintain?entry=${submissionId};307;` });
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it("redirects the signed-out legacy detail link to login", async () => {
  requireMaintainer.mockResolvedValue(null);
  await expect(IntakeDraftPage({ params: Promise.resolve({ submissionId }) }))
    .rejects.toMatchObject({ digest: "NEXT_REDIRECT;replace;/maintain/login;307;" });
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it.each([
  ["signed sample", readSample],
  ["public sample", readPublicSample],
])("isolates the legacy draft detail from the %s session", async (_name, readFixture) => {
  readFixture.mockResolvedValue({ runId: "synthetic-run" });
  await expect(IntakeDraftPage({ params: Promise.resolve({ submissionId }) }))
    .rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  expect(requireMaintainer).not.toHaveBeenCalled();
  expect(withWebsiteDb).not.toHaveBeenCalled();
});

it("rejects a malformed legacy detail path without forwarding query parameters", async () => {
  const malformedId = submissionId + "&state=approved";
  await expect(IntakeDraftPage({ params: Promise.resolve({ submissionId: malformedId }) }))
    .rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  expect(withWebsiteDb).not.toHaveBeenCalled();
});
