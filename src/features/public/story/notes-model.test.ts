import { describe, expect, it } from "vitest";
import { NOTE_LIMITS, noteInput, ownerHashOf, OWNER_HEADER } from "./notes-model";

const page = "s:3f2b1c9e-8a47-4d1e-9b0a-6c5d4e3f2a1b";
const base = { id: "a".repeat(32), page, text: "喵", x: 0.5, y: 0.25 };

describe("noteInput", () => {
  it("accepts a chapter page and a cover page, and trims the text", () => {
    expect(noteInput.parse({ ...base, text: "  今天很暖和  " }).text).toBe("今天很暖和");
    expect(noteInput.safeParse({ ...base, page: page.replace("s:", "c:") }).success).toBe(true);
    expect(noteInput.safeParse({ ...base, page: page.replace("s:", "a:") }).success).toBe(true);
  });

  it("drops unknown fields such as the client's own mine flag", () => {
    expect(noteInput.parse({ ...base, mine: true })).not.toHaveProperty("mine");
  });

  it("refuses positional pages, empty text, long text and positions outside the page", () => {
    for (const bad of [
      { page: "scene-3" }, { page: "photo-2" }, { page: page.replace("s:", "x:") }, { page: "s:not-a-uuid" }, { id: "short" }, { text: "   " },
      { text: "字".repeat(NOTE_LIMITS.text + 1) }, { x: 1.01 }, { y: -0.1 }, { x: Number.NaN },
    ]) expect(noteInput.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(false);
    expect(noteInput.safeParse({ ...base, text: "字".repeat(NOTE_LIMITS.text) }).success).toBe(true);
  });
});

describe("ownerHashOf", () => {
  const withToken = (token: string | null) => new Headers(token === null ? {} : { [OWNER_HEADER]: token });

  it("stores only a hash of the browser's token, the same hash every time", () => {
    const token = "b".repeat(48);
    const hash = ownerHashOf(withToken(token));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(ownerHashOf(withToken(token))).toBe(hash);
    expect(ownerHashOf(withToken("c".repeat(48)))).not.toBe(hash);
  });

  it("has no owner without a usable token", () => {
    for (const token of [null, "", "short", "x".repeat(65), "not a token ".repeat(5)]) expect(ownerHashOf(withToken(token))).toBeNull();
  });
});
