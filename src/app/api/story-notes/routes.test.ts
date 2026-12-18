import { beforeEach, expect, it, vi } from "vitest";

const { addNote, readNotes, deleteOwnNote } = vi.hoisted(() => ({ addNote: vi.fn(), readNotes: vi.fn(), deleteOwnNote: vi.fn() }));
vi.mock("@/features/public/story/notes", () => ({ addNote, readNotes, deleteOwnNote }));

import { DELETE } from "./[noteId]/route";
import { GET, POST } from "./route";

const owner = "d".repeat(48);
const id = "e".repeat(32);
const page = "s:3f2b1c9e-8a47-4d1e-9b0a-6c5d4e3f2a1b";
const post = (body: unknown, token: string | null = owner) => new Request("https://site.example.invalid/api/story-notes", {
  method: "POST",
  headers: { "content-type": "application/json", ...(token ? { "x-note-owner": token } : {}) },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const note = { id, page, text: "喵", x: 0.4, y: 0.6 };

beforeEach(() => vi.clearAllMocks());

it("stores a note under the hash of the browser's token", async () => {
  addNote.mockResolvedValue(true);
  const response = await POST(post({ ...note, mine: true }));
  expect(response.status).toBe(201);
  const [stored, hash] = addNote.mock.calls[0] as [Record<string, unknown>, string];
  expect(stored).toEqual(note);
  expect(hash).toMatch(/^[0-9a-f]{64}$/);
  expect(hash).not.toBe(owner);
});

it("refuses a note without a token, with a positional page, or that is not JSON", async () => {
  expect((await POST(post(note, null))).status).toBe(400);
  expect((await POST(post({ ...note, page: "scene-2" }))).status).toBe(400);
  expect((await POST(post("not json"))).status).toBe(400);
  expect((await POST(post("x".repeat(5000)))).status).toBe(400);
  expect(addNote).not.toHaveBeenCalled();
});

it("says so when a limit is reached or the database is down", async () => {
  addNote.mockResolvedValueOnce(false);
  expect((await POST(post(note))).status).toBe(429);
  addNote.mockRejectedValueOnce(new Error("down"));
  expect((await POST(post(note))).status).toBe(503);
});

it("lists notes with the caller's hash, and shows none rather than an error when the read fails", async () => {
  readNotes.mockResolvedValueOnce([{ ...note, mine: true }]);
  const ok = await GET(new Request("https://site.example.invalid/api/story-notes", { headers: { "x-note-owner": owner } }));
  expect(await ok.json()).toEqual({ notes: [{ ...note, mine: true }] });
  expect(readNotes.mock.calls[0]?.[0]).toMatch(/^[0-9a-f]{64}$/);
  expect(ok.headers.get("cache-control")).toBe("private, no-store");

  readNotes.mockRejectedValueOnce(new Error("down"));
  const failed = await GET(new Request("https://site.example.invalid/api/story-notes"));
  expect(failed.status).toBe(200);
  expect(await failed.json()).toEqual({ notes: [] });
  expect(readNotes.mock.calls[1]?.[0]).toBeNull();
});

it("removes a note only for the browser that wrote it", async () => {
  deleteOwnNote.mockResolvedValue(true);
  const del = (noteId: string, token: string | null = owner) => DELETE(
    new Request("https://site.example.invalid/api/story-notes/" + noteId, { method: "DELETE", headers: token ? { "x-note-owner": token } : {} }),
    { params: Promise.resolve({ noteId }) },
  );
  expect((await del(id)).status).toBe(204);
  expect(deleteOwnNote.mock.calls[0]?.[0]).toBe(id);
  expect(deleteOwnNote.mock.calls[0]?.[1]).toMatch(/^[0-9a-f]{64}$/);
  expect((await del(id, null)).status).toBe(400);
  expect((await del("nope")).status).toBe(400);
  expect(deleteOwnNote).toHaveBeenCalledTimes(1);
});
