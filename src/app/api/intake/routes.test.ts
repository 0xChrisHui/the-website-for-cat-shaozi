import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { senderHash } from "@/features/foundation/intake";
import { POST as prepare } from "./prepare/route";
import { POST as submit } from "./submit/route";
import { POST as debugSubmit } from "../debug/intake/submit/route";

const { withWebsiteDb, queryRows, issueSignedToken, presignUrl } = vi.hoisted(() => ({
  withWebsiteDb: vi.fn(),
  queryRows: vi.fn(),
  issueSignedToken: vi.fn(),
  presignUrl: vi.fn(),
}));
vi.mock("@/lib/supabase/database", () => ({ withWebsiteDb, queryRows }));
vi.mock("@vercel/blob", () => ({ issueSignedToken, presignUrl }));

const origin = "https://intake-preview.example.invalid";
const token = "synthetic-preview-token-for-route-test";
const sender = "fixture@example.invalid";
const photo = {
  kind: "photo",
  position: 0,
  attachmentRef: {
    objectKey: "synthetic-stage",
    sizeBytes: 5 * 1024 ** 2,
    mediaType: "image/heic",
    sha256: "a".repeat(64),
  },
};

function request(path: string, {
  base = origin, authorization = token, email = sender, metadata = {},
} = {}) {
  return new Request(base + "/api/intake/" + path, {
    method: "POST",
    headers: { authorization: "Bearer " + authorization, "content-type": "application/json" },
    body: JSON.stringify({ sender: email, ...metadata }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("CI", "false");
  vi.stubEnv("TEST_CALLBACK_ORIGIN", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.example.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
  vi.stubEnv("SUPABASE_PROJECT_REF", "synthetic");
  vi.stubEnv("MAINTAINER_UID", "050ac57a-ec5e-492d-815a-277f70c99481");
  vi.stubEnv("EXPECTED_DATABASE_HOST", "database.example.invalid");
  vi.stubEnv("DATABASE_URL", "postgres://database.example.invalid/postgres");
  vi.stubEnv("SAMPLE_SESSION_SECRET", "synthetic-session-signing-key-for-test");
  vi.stubEnv("STAGE0_INTAKE_TOKEN", token);
  vi.stubEnv("GROK_SENDER_SHA256", senderHash(sender));
  vi.stubEnv("GROK_ALBUM_SENDER_SHA256", undefined);
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "synthetic-blob-token");
  vi.stubEnv("BLOB_STORE_HOST", "blob.example.invalid");
});
afterEach(() => vi.unstubAllEnvs());

it("accepts a production diary only at its own origin with the production credential", async () => {
  const productionOrigin = "https://production.example.invalid";
  const productionToken = "synthetic-production-intake-route-token";
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("PROD_CALLBACK_ORIGIN", productionOrigin);
  vi.stubEnv("GROK_INTAKE_TOKEN", productionToken);
  const auth = { base: productionOrigin, authorization: productionToken };
  expect((await prepare(request("prepare", auth))).status).toBe(404);
  expect((await submit(request("submit", auth))).status).toBe(404);
  expect(issueSignedToken).not.toHaveBeenCalled();
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", ["vercel", "blob", "rw", "synthetic", "fixture"].join("_"));
  vi.stubEnv("BLOB_STORE_HOST", "synthetic.private.blob.vercel-storage.com");
  expect((await submit(request("submit", { authorization: productionToken }))).status).toBe(404);
  expect((await submit(request("submit", { base: productionOrigin }))).status).toBe(401);
  expect((await submit(request("submit", { ...auth, email: "unlisted@example.invalid" }))).status).toBe(403);
  expect((await debugSubmit(request("submit", auth))).status).toBe(404);
  expect(withWebsiteDb).not.toHaveBeenCalled();
  const query = vi.fn().mockResolvedValue({ rowCount: 1 });
  withWebsiteDb.mockImplementationOnce((run) => run({ query }));
  queryRows.mockResolvedValueOnce([]);
  const response = await submit(request("submit", { ...auth, metadata: {
    eventId: "synthetic-production-event", receivedAt: "2026-01-01T17:00:00Z",
    items: [{ kind: "diary", position: 0, diaryText: "Undated diary" }],
  } }));
  expect(response.status).toBe(202);
  expect(query.mock.calls.filter(([sql]) => sql.startsWith("insert into submissions"))).toHaveLength(1);
  vi.stubEnv("VERCEL_ENV", "preview");
  expect((await submit(request("submit", { authorization: productionToken }))).status).toBe(401);
});

it("issues one private production photo grant in the production worker namespace", async () => {
  const productionOrigin = "https://production.example.invalid";
  const productionToken = "synthetic-production-intake-route-token";
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("PROD_CALLBACK_ORIGIN", productionOrigin);
  vi.stubEnv("GROK_INTAKE_TOKEN", productionToken);
  issueSignedToken.mockResolvedValueOnce("signed-test-grant");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", ["vercel", "blob", "rw", "synthetic", "fixture"].join("_"));
  vi.stubEnv("BLOB_STORE_HOST", "synthetic.private.blob.vercel-storage.com");
  presignUrl.mockResolvedValueOnce({ presignedUrl: productionOrigin + "/signed-upload" });
  const query = vi.fn().mockResolvedValue({ rows: [{ count: 0, bytes: "0" }] });
  queryRows.mockResolvedValueOnce([{ requests: 0, bytes: "0" }]);
  withWebsiteDb.mockImplementationOnce((run) => run({ query }));
  const { sizeBytes, mediaType, sha256 } = photo.attachmentRef;
  const response = await prepare(request("prepare", { base: productionOrigin, authorization: productionToken,
    metadata: { eventId: "prod-photo", position: 0, sizeBytes, mediaType, sha256 },
  }));
  expect(response.status).toBe(200);
  const { objectKey } = await response.json();
  expect(objectKey).toMatch(/^stage0\/prod\/[a-f0-9-]{36}$/);
  expect(presignUrl).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    access: "private", pathname: objectKey, allowOverwrite: false,
  }));
});

it.each([["prepare", prepare], ["submit", submit]] as const)("%s is restricted to the approved preview origin", async (path, post) => {
  expect((await post(request(path, { base: "https://other.example.invalid" }))).status).toBe(404);
  vi.stubEnv("VERCEL_ENV", "production");
  expect((await post(request(path))).status).toBe(404);
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("TEST_CALLBACK_ORIGIN", undefined);
  expect((await post(request(path))).status).toBe(404);
  expect(withWebsiteDb).not.toHaveBeenCalled();
  expect(issueSignedToken).not.toHaveBeenCalled();
});

it.each([["prepare", prepare], ["submit", submit]] as const)("%s enforces token, allowlist and schema before side effects", async (path, post) => {
  expect((await post(request(path, { authorization: "other-token" }))).status).toBe(401);
  expect((await post(request(path, { email: "unlisted@example.invalid" }))).status).toBe(403);
  expect((await post(request(path))).status).toBe(400);
  expect(withWebsiteDb).not.toHaveBeenCalled();
  expect(issueSignedToken).not.toHaveBeenCalled();
});

it("submits and replays an undated HEIC from a legacy sender through the same source-scoped storage contract", async () => {
  const query = vi.fn().mockResolvedValue({ rowCount: 1 });
  const runTransaction = (run: (db: { query: typeof query }) => unknown) => run({ query });
  withWebsiteDb.mockImplementationOnce(runTransaction).mockImplementationOnce(runTransaction);
  queryRows.mockResolvedValueOnce([]);

  const metadata = {
    eventId: "synthetic-preview-event",
    receivedAt: "2026-01-01T17:00:00Z",
    items: [photo],
  };
  const accepted = await submit(request("submit", { metadata }));
  expect(accepted.status).toBe(202);
  const { submissionId, jobId } = await accepted.json();
  queryRows.mockResolvedValueOnce([{ id: submissionId, job_id: jobId, sender_hash: senderHash(sender) }]);

  const replay = await submit(request("submit", { metadata }));
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual({ submissionId, jobId, duplicate: true });
  expect(queryRows).toHaveBeenCalledTimes(2);
  expect(queryRows).toHaveBeenLastCalledWith(expect.anything(), expect.any(String),
    ["synthetic-preview-event", "stage0-grok"]);
  expect(query.mock.calls.filter(([sql]) => sql.startsWith("insert into submissions"))).toHaveLength(1);
  const jobWrites = query.mock.calls.filter(([sql]) => sql.startsWith("insert into jobs"));
  expect(jobWrites.map(([, parameters]) => parameters))
    .toEqual([[jobId, { submissionId, items: [photo], prepareDisplay: true }, "queued"]]);
});

it("rejects a photo whose upload grant does not match before inserting the draft or queue job", async () => {
  const query = vi.fn().mockResolvedValue({ rowCount: 0 });
  withWebsiteDb.mockImplementationOnce((run) => run({ query }));
  queryRows.mockResolvedValueOnce([]);

  const response = await submit(request("submit", { metadata: {
    eventId: "no-matching-grant",
    receivedAt: "2026-01-01T17:00:00Z",
    items: [photo, { kind: "diary", position: 1, diaryText: "Synthetic diary" }],
  } }));

  expect(response.status).toBe(400);
  expect(query.mock.calls.some(([sql]) => /^insert/i.test(sql.trim()))).toBe(false);
  expect(issueSignedToken).not.toHaveBeenCalled();
});

it("issues an album sender a grant and marks the entire submission once across retries", async () => {
  const email = "album@example.invalid";
  const hash = senderHash(email);
  vi.stubEnv("GROK_ALBUM_SENDER_SHA256", hash);
  const eventId = "synthetic-album-event";
  const { sizeBytes, mediaType, sha256 } = photo.attachmentRef;
  const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ count: 0, bytes: "0" }] });
  const transaction = (run: (db: { query: typeof query }) => unknown) => run({ query });
  withWebsiteDb.mockImplementationOnce(transaction).mockImplementationOnce(transaction)
    .mockImplementationOnce(transaction).mockImplementationOnce(transaction);
  issueSignedToken.mockResolvedValueOnce("synthetic-grant");
  presignUrl.mockResolvedValueOnce({ presignedUrl: origin + "/synthetic-upload" });
  queryRows.mockResolvedValueOnce([{ requests: 0, bytes: "0" }]);
  const grant = await prepare(request("prepare", {
    email: email.toUpperCase(), metadata: { eventId, position: 0, sizeBytes, mediaType, sha256 },
  }));
  expect(grant.status).toBe(200);
  const { objectKey, expiresAt } = await grant.json();
  expect(query).toHaveBeenCalledWith(expect.stringContaining("insert into stage0_uploads"),
    [objectKey, eventId, hash, 0, mediaType, sizeBytes, sha256, new Date(expiresAt)]);

  const originalText = "一段留在后台的说明";
  const receivedAt = "2026-01-01T17:00:00Z";
  const metadata = {
    eventId, receivedAt, originalText,
    items: [{ ...photo, attachmentRef: { ...photo.attachmentRef, objectKey } },
      { kind: "diary", position: 1, diaryText: originalText }],
  };
  queryRows.mockResolvedValueOnce([]);
  const accepted = await submit(request("submit", { email, metadata }));
  expect(accepted.status).toBe(202);
  const { submissionId, jobId } = await accepted.json();
  const existing = { id: submissionId, job_id: jobId, sender_hash: hash };
  queryRows.mockResolvedValueOnce([existing]).mockResolvedValueOnce([existing]);
  const replay = await submit(request("submit", { email, metadata }));
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual({ submissionId, jobId, duplicate: true });
  expect((await submit(request("submit", { metadata }))).status).toBe(409);
  expect((await submit(request("submit", { email: "other@example.invalid", metadata }))).status).toBe(403);
  expect(query.mock.calls.filter(([sql]) => sql.startsWith("insert into submissions"))).toEqual([
    [expect.stringContaining("album_only"), [submissionId, eventId, hash, receivedAt, "stage0-grok", originalText, true]],
  ]);
});

it("rejects bodies above 256 KiB before opening a database transaction", async () => {
  const response = await submit(request("submit", { metadata: {
    eventId: "oversized-metadata",
    receivedAt: "2026-01-01T17:00:00Z",
    items: Array.from({ length: 5 }, (_, position) => ({
      kind: "diary", position, diaryText: "a".repeat(64_000),
    })),
  } }));

  expect(response.status).toBe(413);
  expect(withWebsiteDb).not.toHaveBeenCalled();
});
