import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const itemId = "00000000-0000-4000-8000-000000000021";
const versionId = "00000000-0000-4000-8000-000000000022";
const replacement = "00000000-0000-4000-8000-000000000023";
const mocks = vi.hoisted(() => ({
  view: vi.fn(), query: vi.fn(), enhanced: vi.fn(), canonical: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/features/public/timeline", () => ({ readPublishedView: mocks.view }));
vi.mock("@/lib/env", () => ({ readSiteEnv: () => ({ BLOB_STORE_HOST: "synthetic", BLOB_READ_WRITE_TOKEN: "synthetic" }) }));
vi.mock("@/lib/supabase/database", () => ({ withWebsiteDb: (run: (db: unknown) => unknown) => run({ query: mocks.query }) }));
vi.mock("@/features/intake/review-display", () => ({ reviewDisplayBlob: () => ({ read: mocks.enhanced }) }));
vi.mock("@/lib/adapters/blob", () => ({ createBlobReader: () => ({ read: mocks.canonical }) }));

function media() {
  return GET(new Request("http://localhost/api/media/" + itemId), { params: Promise.resolve({ itemId }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.view.mockResolvedValue({ sample: false, items: [{ itemId, currentVersionId: versionId, publicMediaRef: "/api/media/" + itemId }] });
  mocks.query.mockResolvedValue({ rows: [{ id: replacement }] });
});

it.each(["missing", "read error"])("serves the authorized same-version canonical derivative after replacement %s", async (reason) => {
  if (reason === "missing") mocks.enhanced.mockResolvedValue(null);
  else mocks.enhanced.mockRejectedValue(new Error("storage unavailable"));
  mocks.canonical.mockResolvedValue(Uint8Array.of(1, 2, 3));
  const response = await media();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=3600");
  expect(mocks.enhanced).toHaveBeenCalledWith(`memorial/enhanced/${itemId}/${versionId}/${replacement}`, expect.any(AbortSignal));
  expect(mocks.canonical).toHaveBeenCalledWith(`memorial/display/${itemId}/${versionId}`);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
});

it("keeps sample photos out of shared caches", async () => {
  mocks.view.mockResolvedValue({ sample: true, items: [{ itemId, currentVersionId: versionId, publicMediaRef: "/api/media/" + itemId }] });
  mocks.query.mockResolvedValue({ rows: [] });
  const response = await media();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
});

it("does not consult replacement history or canonical storage after withdrawal", async () => {
  mocks.view.mockResolvedValue({ items: [], sample: false });
  expect((await media()).status).toBe(404);
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.canonical).not.toHaveBeenCalled();
  expect(mocks.enhanced).not.toHaveBeenCalled();
});
