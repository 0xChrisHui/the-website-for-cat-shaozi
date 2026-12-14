import { beforeEach, describe, expect, it, vi } from "vitest";
import { approveInbox, approveSubmission, ReviewConflict, ReviewPreparationRequired } from "./approve";
import { bindInboxItem, draftToken } from "./inbox-policy";
import { saveReviewDraft } from "./draft";
import { saveInboxEdits } from "./bulk";
import { createAutoApprover } from "./auto-approve";
import { readReviewForm, testPhotoReview } from "./photo-decision";
import { stagePhotoReplacement } from "./photo-replacement";
import { withdrawSubmission } from "./withdraw";
import { displayKey } from "@/features/public/media-key";
import type { ReviewItem } from "./store";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  display: vi.fn(),
  writeDisplay: vi.fn(),
  readSample: vi.fn(),
  readPublicSample: vi.fn(),
  requireMaintainer: vi.fn(),
  query: vi.fn(),
  queryRows: vi.fn(),
  withWebsiteDb: vi.fn(),
}));

vi.mock("@/features/foundation/samples", () => ({
  readSample: mocks.readSample,
  readPublicSample: mocks.readPublicSample,
}));
vi.mock("@/lib/supabase/server", () => ({ requireMaintainer: mocks.requireMaintainer }));
vi.mock("@/lib/supabase/database", () => ({
  withWebsiteDb: mocks.withWebsiteDb,
  queryRows: mocks.queryRows,
}));
vi.mock("@/features/intake/review-display", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/intake/review-display")>(),
  reviewDisplayBlob: () => ({ read: mocks.display, write: mocks.writeDisplay }),
}));
vi.mock("@/lib/env", () => ({
  readSiteEnv: () => ({
    environment: "development", DATABASE_URL: "synthetic", SUPABASE_PROJECT_REF: "synthetic",
    EXPECTED_DATABASE_HOST: "synthetic.invalid", GROK_SENDER_SHA256: "1".repeat(64),
    BLOB_READ_WRITE_TOKEN: "synthetic", BLOB_STORE_HOST: "example.invalid",
  }),
}));

const submissionId = "00000000-0000-4000-8000-000000000001";
const itemId = "00000000-0000-4000-8000-000000000002";
const versionId = "00000000-0000-4000-8000-000000000003";
const requestId = "00000000-0000-4000-8000-000000000004";
const approvedAt = "2026-01-02T01:00:01.012Z";
const decision = { itemId, versionId, publicView: true, arweave: false, nft: false };
const input = { submissionId, requestId, decisions: [decision] };
const item: ReviewItem = {
  id: itemId, kind: "photo", position: 0, exclusion: "none", withdrawn_at: null,
  version_id: versionId, version_number: 1, historical_approval: false, draft_version: "100", caption: null, local_date: "2026-01-02", diary_text: null, title: "合成授权照片",
  processed_media_ref: displayKey(itemId, versionId),
  rights: { public_view: true, private_export: false, arweave: false, nft: false },
  approval: null,
  pending_revision: null, approved_revision_id: null, tags: null,
};
const previous = {
  item_id: itemId, version_id: versionId, approved_at: approvedAt, source: "manual",
  published: true, public_view: true, private_export: false, arweave: false, nft: false,
  recipient_config_version: null,
};

function current(row: ReviewItem) {
  mocks.queryRows.mockResolvedValueOnce([{ sender_hash: "1".repeat(64) }]).mockResolvedValueOnce([row]);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.readSample.mockResolvedValue(null);
  mocks.readPublicSample.mockResolvedValue(null);
  mocks.requireMaintainer.mockResolvedValue({ id: "synthetic" });
  mocks.withWebsiteDb.mockImplementation((run) => run({ query: mocks.query }));
  mocks.query.mockResolvedValue({ rows: [{ approved_at: new Date(approvedAt) }] });
});

describe("manual confirmation", () => {
  it.each([null, { runId: submissionId }])("denies anonymous/public-only sessions (%o)", async (ticket) => {
    mocks.readPublicSample.mockResolvedValue(ticket);
    mocks.requireMaintainer.mockResolvedValue(null);
    await expect(approveSubmission(input)).rejects.toBeInstanceOf(ReviewConflict);
    await expect(withdrawSubmission(submissionId)).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.withWebsiteDb).not.toHaveBeenCalled();
  });

  it("writes a manual snapshot once and returns the same snapshot on retry", async () => {
    current(item);
    current({ ...item, approval: previous });
    const first = await approveSubmission(input);
    expect(first).toEqual([{ ...decision, source: "manual", approvedAt }]);
    expect(await approveSubmission(input)).toEqual(first);
    const inserts = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into approvals"));
    expect(inserts).toHaveLength(1);
    expect(inserts[0]?.[1]).toEqual([itemId, versionId, true, false]);
  });

  it("invalidates the same scope when a new approval grants private export", async () => {
    current({ ...item, rights: { ...item.rights!, private_export: true } });
    await approveSubmission(input);
    const statements = mocks.query.mock.calls.map(([statement]) => statement);
    expect(statements[0]).toContain("pg_advisory_xact_lock");
    expect(statements).toContainEqual(expect.stringContaining("update current_export set downloadable=false"));
    expect(statements).toContainEqual(expect.stringContaining("update private_export_objects"));
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("insert into approvals"),
      [itemId, versionId, true, true]);
  });

  it("writes the outbox binding and exact queue payload with the eligible manual approval", async () => {
    current({ ...item, rights: { ...item.rights!, arweave: true } });
    mocks.query.mockImplementation(async (sql: string) => sql.includes("insert into approvals")
      ? { rows: [{ approved_at: new Date(approvedAt) }] }
      : { rowCount: 1, rows: [] });
    await approveSubmission({ ...input, decisions: [{ ...decision, arweave: true }] });
    const inserts = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into"));
    expect(inserts.map(([sql]) => /insert into (\w+)/.exec(sql)?.[1]))
      .toEqual(["approvals", "test_photo_jobs", "jobs"]);
    const [jobId] = inserts[1]?.[1] ?? [];
    expect(inserts[1]?.[1]).toEqual([jobId, itemId, versionId]);
    expect(inserts[2]?.[1]).toEqual([jobId, "permanent.archive-photo", { itemId }]);
    expect(mocks.withWebsiteDb).toHaveBeenCalledOnce();
  });

  it("submits an explicit fixed recipient through the review form and binds its manual job", async () => {
    const form = new FormData();
    form.set("item", itemId + "/" + versionId);
    form.set("public-" + itemId, "on");
    const choice = "test-photo-" + itemId;
    expect(readReviewForm(form)).toEqual([decision]);
    const eligible = { ...item, rights: { ...item.rights!, arweave: true, nft: true } };
    mocks.query.mockImplementation(async (sql: string) => {
      if (sql.includes("from site_settings")) return { rows: [{ value: {
        archive: false, mint: false, recipientVersion: requestId,
      } }] };
      if (sql.includes("insert into approvals")) return { rows: [{ approved_at: new Date(approvedAt) }] };
      return { rowCount: 1, rows: [] };
    });

    form.set(choice, submissionId);
    current(eligible);
    await expect(approveSubmission({ ...input, decisions: readReviewForm(form) })).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into approvals"))).toBe(false);

    form.set(choice, requestId);
    current(eligible);
    await expect(approveSubmission({ ...input, decisions: readReviewForm(form) })).resolves.toMatchObject([{
      source: "manual", arweave: true, nft: true, recipientConfigVersion: requestId,
    }]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("insert into approvals"),
      [itemId, versionId, true, false, true, requestId]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("insert into jobs"),
      [expect.any(String), "permanent.archive-photo", { itemId }]);
    expect(testPhotoReview("production", null)).toBe(false);
    expect(testPhotoReview("preview", { runId: requestId })).toBe(false);
    form.append(choice, "archive");
    expect(() => readReviewForm(form)).toThrow();
  });

  it.each([
    { version_id: requestId },
    { rights: { ...item.rights!, public_view: false } },
    { rights: null },
    { exclusion: "explicit" },
    { withdrawn_at: approvedAt },
    { processed_media_ref: "https://original.example.invalid/private" },
    { approval: { ...previous, published: false, public_view: false } },
  ])("rejects stale or ineligible state %o before inserting", async (change) => {
    current({ ...item, ...change });
    await expect(approveSubmission(input)).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into approvals"))).toBe(false);
  });

  it("rejects an out-of-scope submission and an unauthorized permanent operation", async () => {
    mocks.queryRows.mockResolvedValueOnce([]);
    await expect(approveSubmission(input)).rejects.toBeInstanceOf(ReviewConflict);
    current(item);
    await expect(approveSubmission({ ...input, decisions: [{ ...decision, arweave: true }] }))
      .rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.query.mock.calls.some(([sql]) => /insert into (jobs|approvals)/.test(sql))).toBe(false);
  });

  it("scopes signed sample review to that run and marks withdrawal without deleting receipts", async () => {
    mocks.readSample.mockResolvedValue({ runId: requestId });
    mocks.queryRows.mockResolvedValueOnce([{ sender_hash: "1".repeat(64) }]);
    mocks.query.mockResolvedValue({ rowCount: 1, rows: [] });
    await withdrawSubmission(submissionId);
    expect(mocks.queryRows).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("for update"),
      ["memorial-review-sample", "memorial-review-sample:" + requestId, submissionId]);
    const statements = mocks.query.mock.calls.map(([statement]) => statement);
    expect(statements.some((statement) => /operation_receipts/i.test(statement))).toBe(false);
    expect(statements.filter((statement) => /^delete/i.test(statement.trim()))).toEqual([
      expect.stringContaining("delete from private_export_objects"),
    ]);
    expect(statements[0]).toContain("pg_advisory_xact_lock");
    expect(statements).toContainEqual(expect.stringContaining("update private_export_objects"));
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set withdrawn_at = now()"), [submissionId]);
  });
});

const secondId = "00000000-0000-4000-8000-000000000005";
const secondVersion = "00000000-0000-4000-8000-000000000006";
const firstPhoto = { ...item, version_number: 1, rights: null, local_date: null, processed_media_ref: null };
const secondPhoto = { ...firstPhoto, id: secondId, version_id: secondVersion, position: 3 };
function inboxBinding(first: string | null = "/1111", second: string | null = "/1111",
  rows: ReviewItem[] = [firstPhoto, secondPhoto],
) {
  return rows.map((row, index) => [row.id, row.version_id, row.draft_version, draftToken(row), index === 0 ? first : second]);
}
const received = new Date("2026-01-01T17:00:00Z");

function inbox(items: ReviewItem[], hints: { position: number; exclusionQuote?: string; dateHint?: string }[] = [], sender = "1".repeat(64), status = "done") {
  mocks.queryRows.mockResolvedValueOnce([{ sender_hash: sender, received_at: received }]).mockResolvedValueOnce(items);
  mocks.query.mockImplementation(async (sql: string) => ({
    rowCount: 1,
    rows: sql.includes("as hints") ? [{
      hints: { commonDateHint: "invalid", items: hints },
      positions: items.filter((item) => item.kind === "photo").map(({ position }) => ({ position })),
      automatic_display: true, status,
    }] : [],
  }));
  mocks.display.mockResolvedValue(Buffer.from("synthetic validated derivative"));
}

it.each([false, true])("reserves an untouched version for manual review only when staging before approval (approved=%s)", async (approved) => {
  const row = { ...item, approval: approved ? previous : null, processed_media_ref: null };
  inbox([row]);
  inbox([row]);
  const execute = mocks.query.getMockImplementation()!;
  mocks.query.mockImplementation((sql: string, values?: unknown[]) => sql.includes("insert into review_photo_replacements")
    ? { rows: [{ id: requestId }] } : execute(sql, values));
  const upload = new Request("http://localhost", { method: "POST", headers: { "content-type": "image/webp" },
    body: Buffer.from("UklGRh4AAABXRUJQVlA4TBEAAAAvHgAEAAdQtAL1qf+BiOh/AAA=", "base64") });
  expect(await stagePhotoReplacement({ submissionId, itemId, versionId }, draftToken(row), upload)).toBe(requestId);
  const lock = mocks.query.mock.calls.findIndex(([sql]) => sql.includes("pg_advisory_xact_lock"));
  const rowLock = mocks.queryRows.mock.calls.findIndex(([, sql]) => sql.includes("from submissions") && sql.includes("for update"));
  expect(lock).toBeGreaterThanOrEqual(0);
  expect(rowLock).toBeGreaterThanOrEqual(0);
  expect(mocks.query.mock.invocationCallOrder[lock]!).toBeLessThan(mocks.queryRows.mock.invocationCallOrder[rowLock]!);
  expect(mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into item_version_display"))).toEqual(approved ? [] : [
    ["insert into item_version_display (version_id) values ($1) on conflict (version_id) do nothing", [versionId]],
  ]);
});

describe("one-click inbox approval", () => {
  it("approves both exact previews, records no-chain rights only on the second, and replays without writes", async () => {
    const hints = [{ position: 3, exclusionQuote: "第 2 张不要上链" }];
    inbox([firstPhoto, secondPhoto], hints);
    await approveInbox(submissionId, inboxBinding("/1111", "/1100"));
    expect(mocks.display.mock.calls.map(([key]) => key)).toEqual([
      displayKey(itemId, versionId), displayKey(secondId, secondVersion),
    ]);
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("set local_date"))).toBe(false);
    const writes = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into item_usage_rights"));
    expect(writes.map(([, params]) => params)).toEqual([
      [itemId, true, true, true, true], [secondId, true, true, false, false],
    ]);
    const approvals = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into approvals"));
    expect(approvals.map(([, params]) => params)).toEqual([
      [itemId, versionId, true, true, "manual"], [secondId, secondVersion, true, true, "manual"],
    ]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("update current_export"));
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into jobs") || sql.includes("test_photo_jobs"))).toBe(false);

    mocks.query.mockClear();
    inbox([
      { ...firstPhoto, approval: { ...previous, private_export: true } },
      { ...secondPhoto, approval: { ...previous, private_export: true, item_id: secondId, version_id: secondVersion } },
    ], hints);
    await approveInbox(submissionId, inboxBinding("/1111", "/1100"));
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into") || sql.includes("update current_export"))).toBe(false);
  });

  it("honors separate site and ZIP restrictions and intersects saved overrides", async () => {
    const rows = [
      { ...firstPhoto, rights: { public_view: true, private_export: true, arweave: false, nft: false } },
      secondPhoto,
    ];
    inbox(rows, [{ position: 0, exclusionQuote: "不要公开" }, { position: 3, exclusionQuote: "Do not include this in the ZIP." }]);
    await approveInbox(submissionId, inboxBinding("/0100", "/1011", rows));
    const writes = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into item_usage_rights"));
    expect(writes.map(([, params]) => params)).toEqual([
      [itemId, false, true, false, false], [secondId, true, false, true, true],
    ]);
  });

  it("leaves ambiguous, historically approved, and previously approved items untouched", async () => {
    const rows = [{ ...firstPhoto, historical_approval: true }, secondPhoto];
    inbox(rows, [{ position: 3, exclusionQuote: "请先别用" }]);
    await expect(approveInbox(submissionId, inboxBinding(null, null, rows))).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into"))).toBe(false);
  });

  it.each([
    { label: "withdrawn", row: { ...secondPhoto, withdrawn_at: "2026-01-03T00:00:00Z" } },
    { label: "stale", row: { ...secondPhoto, version_id: requestId } },
  ])("rejects a $label binding before any writes", async ({ row }) => {
    inbox([firstPhoto, row]);
    await expect(approveInbox(submissionId, inboxBinding())).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.display).not.toHaveBeenCalled();
  });

  it("checks session and submission scope independently of intake fingerprints", async () => {
    mocks.requireMaintainer.mockResolvedValueOnce(null);
    await expect(approveInbox(submissionId, inboxBinding())).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.withWebsiteDb).not.toHaveBeenCalled();
    mocks.queryRows.mockResolvedValueOnce([]);
    await expect(approveInbox(submissionId, inboxBinding())).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.display).not.toHaveBeenCalled();
    inbox([firstPhoto, secondPhoto], [], "2".repeat(64));
    await expect(approveInbox(submissionId, inboxBinding())).resolves.toBeUndefined();
  });

  it("rejects approval if the exact derivative cannot be read", async () => {
    inbox([firstPhoto, secondPhoto]);
    mocks.display.mockResolvedValue(null);
    await expect(approveInbox(submissionId, inboxBinding())).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into"))).toBe(false);
  });

  it("prevents the legacy form from opting a no-chain item into permanent work", async () => {
    const eligible = { ...item, rights: { ...item.rights!, arweave: true, nft: true } };
    inbox([eligible], [{ position: 0, exclusionQuote: "Don't put this on-chain." }]);
    await expect(approveSubmission({ ...input, decisions: [{ ...decision, arweave: true }] }))
      .rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into"))).toBe(false);
  });
});

it("uses eligible diary destinations and preserves already granted private ZIP on a legacy excluded photo", async () => {
  const rows = [
    { ...firstPhoto, kind: "diary", diary_text: "合成日记", local_date: "2026-01-01" },
    { ...secondPhoto, exclusion: "explicit", rights: { public_view: true, private_export: true, arweave: true, nft: true } },
  ];
  inbox(rows);
  await approveInbox(submissionId, inboxBinding("2026-01-01/1100", "/0100", rows));
  const writes = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into item_usage_rights"));
  expect(writes.map(([, params]) => params)).toEqual([
    [itemId, true, true, false, false], [secondId, false, true, false, false],
  ]);
  expect(mocks.display).not.toHaveBeenCalled();
});

it("rejects a stale action after an in-place rights or date change", async () => {
  inbox([firstPhoto, { ...secondPhoto, local_date: "2026-01-03" }]);
  await expect(approveInbox(submissionId, inboxBinding())).rejects.toBeInstanceOf(ReviewConflict);
  inbox([firstPhoto, { ...secondPhoto, rights: {
    public_view: false, private_export: true, arweave: false, nft: false,
  } }]);
  await expect(approveInbox(submissionId, inboxBinding())).rejects.toBeInstanceOf(ReviewConflict);
  expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into"))).toBe(false);
});

it("keeps an unset date when intake has a date hint", async () => {
  inbox([firstPhoto, secondPhoto], [{ position: 0, dateHint: "2026-01-02" }]);
  await approveInbox(submissionId, inboxBinding());
  expect(mocks.query.mock.calls.some(([sql]) => sql.includes("set local_date"))).toBe(false);
});

it("approves an unaffected attachment while leaving a scoped ambiguity pending", async () => {
  inbox([firstPhoto, secondPhoto], [{ position: 3, exclusionQuote: "请先别用" }]);
  await approveInbox(submissionId, inboxBinding("/1111", null));
  const approvals = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into approvals"));
  expect(approvals.map(([, params]) => params)).toEqual([[itemId, versionId, true, true, "manual"]]);
});

it("preserves original and derivative bindings on save, leaves approval empty, and rejects a competing save and approval", async () => {
  const form = new FormData();
  form.set("date", "");
  form.set("title", "修改后的照片");
  form.set("caption", "合成图注");
  const bound = inboxBinding("2026-01-02/1000", "/1111", [item, secondPhoto]);
  const edit = bound[0]!.slice(0, 4);
  inbox([item, secondPhoto]);
  await saveReviewDraft(submissionId, edit, form);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set local_date=$2, diary_text=$3"),
    [versionId, null, null, null]);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set title=excluded.title, caption=excluded.caption"),
    [versionId, "修改后的照片", "合成图注"]);
  expect(mocks.query.mock.calls.some(([sql]) => /insert into approvals|set .*file_ref|set .*original_text/.test(sql))).toBe(false);

  const revised = { ...item, draft_version: "101", title: "修改后的照片", caption: "合成图注", local_date: null };
  inbox([revised, secondPhoto]);
  await expect(saveReviewDraft(submissionId, edit, form)).rejects.toBeInstanceOf(ReviewConflict);
  inbox([revised, secondPhoto]);
  await expect(approveInbox(submissionId, bound)).rejects.toBeInstanceOf(ReviewConflict);
  // An older form stays stale even if the intervening edits restored the same content.
  inbox([{ ...item, draft_version: revised.draft_version }, secondPhoto]);
  await expect(saveReviewDraft(submissionId, edit, form)).rejects.toBeInstanceOf(ReviewConflict);
  inbox([{ ...revised, withdrawn_at: approvedAt }, secondPhoto]);
  await expect(saveReviewDraft(submissionId, [itemId, versionId, revised.draft_version, draftToken(revised)], form))
    .rejects.toBeInstanceOf(ReviewConflict);
});

it("keeps a failed intake pending and does not approve any of its attachments", async () => {
  inbox([firstPhoto, secondPhoto], [], "1".repeat(64), "needs_attention");
  await expect(approveInbox(submissionId, inboxBinding())).rejects.toBeInstanceOf(ReviewPreparationRequired);
  expect(mocks.display).not.toHaveBeenCalled();
  expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into approvals"))).toBe(false);
});

it("keeps manual intake even when a legacy automatic setting is enabled", async () => {
  const transaction = vi.fn();
  const query = vi.fn().mockResolvedValue({ rows: [{
    version: 1, value: { enabled: true, sender: "1".repeat(64), confirmedAt: approvedAt },
  }] });
  await createAutoApprover(transaction, {
    root: "synthetic", blob: { read: vi.fn(), write: vi.fn() }, signal: AbortSignal.timeout(1000),
  })({ query } as never);
  expect(query).toHaveBeenCalledOnce();
  expect(query).toHaveBeenCalledWith(expect.stringContaining("from site_settings"), ["review.auto-approval"]);
  expect(transaction).not.toHaveBeenCalled();
});

describe("opt-in automatic approval", () => {
  const active = { version: 2, value: { mode: "new-submissions-v1", sender: "1".repeat(64), confirmedAt: approvedAt } };
  const diary = { ...secondPhoto, kind: "diary", diary_text: "自动审核合成日记" };
  const run = (transaction: ReturnType<typeof vi.fn>) => createAutoApprover(transaction as never, {
    root: "unused", blob: { read: mocks.display, write: vi.fn() }, signal: AbortSignal.timeout(5000),
  })({ query: mocks.query } as never);

  function workerQueries(stillEnabled: boolean, row: ReviewItem, restriction?: string) {
    let reads = 0;
    mocks.queryRows.mockResolvedValue([row]);
    mocks.query.mockImplementation(async (sql: string) => {
      if (sql.includes("from site_settings")) return { rows: (!reads++ || stillEnabled) ? [active] : [] };
      if (sql.includes("select s.id,s.received_at")) return { rows: [{ id: submissionId, received_at: received }] };
      if (sql.includes("as hints")) return { rows: [{ status: "done", positions: [], hints: {
        items: restriction ? [{ position: row.position, exclusionQuote: restriction }] : [],
      } }] };
      return { rows: [], rowCount: 1 };
    });
    return vi.fn((cb) => cb({ query: mocks.query }));
  }

  it("lets other worker jobs proceed when the settings scan times out", async () => {
    const transaction = vi.fn();
    mocks.query.mockRejectedValueOnce(new Error("synthetic timeout"));
    await expect(run(transaction)).resolves.toBeUndefined();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("also scans album-only submissions from the second sender while automatic approval is on", async () => {
    await run(workerQueries(true, diary));
    const scan = mocks.query.mock.calls.map(([statement]) => statement).find((statement) => statement.includes("select s.id,s.received_at"));
    expect(scan).toContain("(s.sender_hash=$2 or s.album_only)");
  });

  it("does not scan anything when automatic approval is switched off", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ version: 3, value: {} }] });
    const transaction = vi.fn();
    await createAutoApprover(transaction as never, {
      root: "unused", blob: { read: mocks.display, write: vi.fn() }, signal: AbortSignal.timeout(5000),
    })({ query } as never);
    expect(query).toHaveBeenCalledOnce();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("scans older drafts after opting into historical approval, even if their title and date were edited", async () => {
    workerQueries(true, { ...diary, title: "已补标题", local_date: "2024-04-12" });
    const original = mocks.query.getMockImplementation()!;
    const history = { ...active, value: { ...active.value, mode: "pending-history-v1" } };
    mocks.query.mockImplementation(async (sql: string, parameters?: unknown[]) => {
      if (sql.includes("from site_settings")) return { rows: [history] };
      if (sql.includes("select s.id,s.received_at") && parameters?.[2] !== null) return { rows: [] };
      return original(sql, parameters);
    });
    await run(vi.fn((cb) => cb({ query: mocks.query })));
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("insert into approvals"),
      [secondId, secondVersion, true, true, "automatic"]);
  });

  it("leaves a staged replacement for manual review while approving an unaffected attachment", async () => {
    const transaction = workerQueries(false, diary);
    const original = mocks.query.getMockImplementation()!;
    const history = { ...active, value: { ...active.value, mode: "pending-history-v1" } };
    mocks.query.mockImplementation(async (sql: string, parameters?: unknown[]) => {
      if (sql.includes("from site_settings")) return { rows: [history] };
      return original(sql, parameters);
    });
    mocks.queryRows.mockResolvedValue([diary, { ...firstPhoto, replacement_waiting: true }]);
    await run(transaction);
    expect(mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into approvals")).map(([, params]) => params))
      .toEqual([[secondId, secondVersion, true, true, "automatic"]]);
  });

  it("rechecks opt-in under the website's scope lock and retains a disabled submission for manual review", async () => {
    await run(workerQueries(false, diary));
    const sql = mocks.query.mock.calls.map(([statement]) => statement);
    expect(sql.indexOf(sql.find((value) => value.includes("pg_advisory_xact_lock")))).toBeLessThan(
      sql.lastIndexOf(sql.find((value) => value.includes("from site_settings"))));
    expect(sql.some((statement) => statement.includes("insert into approvals"))).toBe(false);
  });

  it("records an explicit private item as an automatic private result with no permanent jobs", async () => {
    await run(workerQueries(true, { ...diary, exclusion: "explicit" }));
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("insert into approvals"),
      [secondId, secondVersion, false, false, "automatic"]);
    expect(mocks.query.mock.calls.some(([sql]) => /insert into (?:test_photo_jobs|jobs)/.test(sql))).toBe(false);
    expect(mocks.queryRows.mock.calls.some(([, sql]) => /review_metadata_revisions|review_photo_replacements/.test(sql))).toBe(false);
  });

  it("leaves a photo pending if the sanitized derivative cannot be read", async () => {
    mocks.display.mockResolvedValue(null);
    await run(workerQueries(true, { ...firstPhoto, processed_media_ref: displayKey(itemId, versionId) }));
    expect(mocks.display).toHaveBeenCalledWith(displayKey(itemId, versionId), expect.any(AbortSignal));
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into approvals"))).toBe(false);
  });
});

it.each([false, true])("resolves a cleared diary without publishing it (with photo: %s)", async (withPhoto) => {
  const diary = { ...secondPhoto, kind: "diary", diary_text: null };
  const rows = withPhoto ? [firstPhoto, diary] : [diary];
  inbox(rows);
  await approveInbox(submissionId, inboxBinding(withPhoto ? "/1111" : "/0000", "/0000", rows));
  const approvals = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into approvals"));
  expect(approvals.map(([, params]) => params)).toEqual([
    ...(withPhoto ? [[itemId, versionId, true, true, "manual"]] : []),
    [secondId, secondVersion, false, false, "manual"],
  ]);
});

it("saves a workbench-authored diary as its own private pending item", async () => {
  const photo = firstPhoto;
  const form = new FormData();
  form.set("date", "");
  form.set("title", "");
  form.set("caption", "");
  form.set("diary", "合成补写日记");
  inbox([photo]);
  const query = mocks.query.getMockImplementation()!;
  mocks.query.mockImplementation((sql: string, parameters?: unknown[]) =>
    sql.includes("insert into items") ? Promise.resolve({ rows: [{ item_id: secondId }] }) : query(sql, parameters));
  await saveReviewDraft(submissionId, [itemId, versionId, photo.draft_version, draftToken(photo)], form);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("'diary','explicit'"),
    [submissionId, null, "合成补写日记"]);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("insert into item_versions"),
    [submissionId, null, "合成补写日记"]);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("values ($1,false,false)"), [secondId]);
  expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into approvals"))).toBe(false);
});

it("does not create a duplicate diary when a photo editor was opened before a diary existed", async () => {
  const form = new FormData();
  form.set("date", "");
  form.set("title", "");
  form.set("caption", "");
  form.set("diary", "合成过期编辑");
  inbox([firstPhoto, { ...secondPhoto, kind: "diary", diary_text: "既有合成日记" }]);
  await expect(saveReviewDraft(submissionId, [itemId, versionId, firstPhoto.draft_version, draftToken(firstPhoto)], form))
    .rejects.toBeInstanceOf(ReviewConflict);
  expect(mocks.query.mock.calls.some(([sql]) => /insert into items|update item_versions/.test(sql))).toBe(false);
});

it("leaves a cleared but explicitly ambiguous diary pending for source review", async () => {
  const diary = { ...secondPhoto, kind: "diary", diary_text: null, exclusion: "ambiguous" };
  const rows = [firstPhoto, diary];
  inbox(rows);
  await approveInbox(submissionId, inboxBinding("/1111", null, rows));
  const approvals = mocks.query.mock.calls.filter(([sql]) => sql.includes("insert into approvals"));
  expect(approvals.map(([, params]) => params)).toEqual([[itemId, versionId, true, true, "manual"]]);
});

describe("approved metadata revisions", () => {
  const published = { ...item, approval: previous };
  const revision = { id: requestId, local_date: null, title: "新标题", caption: "新图注", diary_text: null, tags: null };
  const pending = { ...published, pending_revision: revision };
  const metadata = { date: null, restrictions: { site: false, chain: false, nft: false, zip: false, uncertain: false } };
  const edit = (row: ReviewItem) => bindInboxItem(row, metadata).slice(0, 4);
  const edits = new FormData();
  edits.set("date", "");
  edits.set("title", revision.title);
  edits.set("caption", revision.caption);

  it("approves removal of an already published diary body without changing its media or grants", async () => {
    const cleared = { ...pending, kind: "diary", diary_text: "previously published", approval: { ...previous, private_export: true },
      rights: { ...item.rights!, public_view: true, private_export: true } };
    inbox([cleared]);
    await approveInbox(submissionId, [bindInboxItem(cleared, metadata)]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set local_date=$2, diary_text=$3"), [versionId, null, "", null]);
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("insert into item_usage_rights"))).toBe(false);
  });

  it("saves only a private revision and rejects stale edits across initial approval and competing saves", async () => {
    inbox([published]);
    await expect(saveReviewDraft(submissionId, edit(item), edits)).rejects.toBeInstanceOf(ReviewConflict);
    inbox([published]);
    await saveReviewDraft(submissionId, edit(published), edits);
    const writes = mocks.query.mock.calls.filter(([sql]) => /insert into|update (?:item|approval|job)/i.test(sql));
    expect(writes).toHaveLength(1);
    expect(writes[0]?.[0]).toContain("insert into review_metadata_revisions");
    expect(writes[0]?.[1]).toEqual([itemId, versionId,
      { local_date: item.local_date, title: item.title, caption: null, diary_text: null, tags: null },
      { local_date: null, title: revision.title, caption: revision.caption, diary_text: null, tags: null }]);
    inbox([pending]);
    await expect(saveReviewDraft(submissionId, edit(published), edits)).rejects.toBeInstanceOf(ReviewConflict);
    inbox([pending]);
    await expect(approveInbox(submissionId, [bindInboxItem(published, metadata)])).rejects.toBeInstanceOf(ReviewConflict);
  });

  it.each([null, Buffer.from("damaged image")])("keeps revisions pending when their exact replacement cannot be decoded", async (bytes) => {
    const row = { ...pending, pending_replacement_id: secondId };
    inbox([row]);
    mocks.display.mockResolvedValue(bytes);
    await expect(approveInbox(submissionId, [bindInboxItem(row, metadata)])).rejects.toBeInstanceOf(ReviewPreparationRequired);
    expect(mocks.display).toHaveBeenCalledWith(`memorial/enhanced/${itemId}/${versionId}/${secondId}`, expect.any(AbortSignal));
    expect(mocks.query.mock.calls.some(([sql]) => /set approved_at|set state='approved'|update item_versions/.test(sql))).toBe(false);
  });

  it("applies exactly the confirmed revision once and preserves original rights, approval and media", async () => {
    const binding = [bindInboxItem(pending, metadata)];
    inbox([pending]);
    await approveInbox(submissionId, binding);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set local_date=$2, diary_text=$3"), [versionId, null, null, null]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set title=excluded.title, caption=excluded.caption"),
      [versionId, revision.title, revision.caption]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set approved_at=clock_timestamp()"), [requestId, versionId]);
    expect(mocks.query.mock.calls.some(([sql]) => /insert into (?:approvals|item_usage_rights|jobs)|set (?:processed_media_ref|file_ref)/i.test(sql))).toBe(false);
    mocks.query.mockClear();
    inbox([{ ...published, approved_revision_id: requestId, draft_version: "101" }]);
    await approveInbox(submissionId, binding);
    expect(mocks.query.mock.calls.some(([sql]) => /insert into|set approved_at/.test(sql))).toBe(false);
  });

  it("leaves a private revision private and rejects stale, withdrawn and newly restricted approvals", async () => {
    const privateItem = { ...pending, exclusion: "explicit", approval: { ...previous, public_view: false, published: false } };
    inbox([privateItem]);
    await approveInbox(submissionId, [bindInboxItem(privateItem, metadata)]);
    expect(mocks.query.mock.calls.some(([sql]) => /insert into (?:approvals|item_usage_rights|jobs)/.test(sql))).toBe(false);
    const binding = [bindInboxItem(pending, metadata)];
    inbox([{ ...pending, pending_revision: { ...revision, id: secondId } }]);
    await expect(approveInbox(submissionId, binding)).rejects.toBeInstanceOf(ReviewConflict);
    inbox([{ ...pending, withdrawn_at: approvedAt }]);
    await expect(approveInbox(submissionId, binding)).rejects.toBeInstanceOf(ReviewConflict);
    inbox([pending], [{ position: 0, exclusionQuote: "不要公开" }]);
    await expect(approveInbox(submissionId, binding)).rejects.toBeInstanceOf(ReviewConflict);
  });

  it("saves unsaved photo tags and related diary edits together before publishing the same submission", async () => {
    const diary = { ...secondPhoto, kind: "diary", diary_text: "旧日记", tags: ["保留"] };
    const rows = [published, diary];
    const bindings = rows.map((row) => bindInboxItem(row, metadata));
    const edits = [
      { itemId, date: "", title: "新标题", caption: "新图注", tags: [" 合成标签 ", "合成标签"] },
      { itemId: secondId, date: "", title: "", caption: "", diary: "新日记", tags: [] },
    ];
    inbox(rows);
    mocks.queryRows.mockResolvedValueOnce([
      { ...pending, pending_revision: { ...revision, tags: ["合成标签"] } },
      { ...diary, diary_text: "新日记", tags: null, draft_version: "101" },
    ]);
    await saveInboxEdits(submissionId, bindings, edits, true);
    expect(mocks.withWebsiteDb).toHaveBeenCalledOnce();
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("insert into review_metadata_revisions"),
      [itemId, versionId, expect.objectContaining({ title: published.title }), expect.objectContaining({ tags: ["合成标签"] })]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("tags=$4::jsonb"), [secondVersion, null, "新日记", null]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("tags=$4::jsonb"),
      [versionId, null, null, JSON.stringify(["合成标签"])]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("insert into approvals"), [secondId, secondVersion, true, true, "manual"]);
  });

  it("rejects a stale submission binding before writing any of its rows", async () => {
    const edits = [{ itemId, date: "", title: "", caption: "", tags: ["新标签"] }];
    const bindings = [published, secondPhoto].map((row) => bindInboxItem(row, metadata));
    inbox([published, { ...secondPhoto, tags: ["来自另一个标签页"] }]);
    await expect(saveInboxEdits(submissionId, bindings, edits, false)).rejects.toBeInstanceOf(ReviewConflict);
    expect(mocks.query.mock.calls.some(([sql]) => /insert into|update item_versions/.test(sql))).toBe(false);
  });
});
