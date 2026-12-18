import { createHash } from "node:crypto";
import { z } from "zod";

/** The most words one browser may leave, and the most one page may hold. Keeps a runaway client from filling the table. */
export const NOTE_LIMITS = { perOwner: 200, perPage: 300, text: 160, bodyBytes: 2048, read: 2000 } as const;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * `s:` is a chapter's lead photo and `c:` the photo on the cover, both on the Story. `a:` is a photo's own page in the
 * album. The ids are stable when chapters or photos are added, and the Story and the album never share a page.
 */
export const notePage = z.string().regex(new RegExp(`^[sca]:${UUID}$`));
export const noteId = z.string().regex(/^[0-9a-f]{32}$/);
const unit = z.number().min(0).max(1);

export const noteInput = z.object({
  id: noteId,
  page: notePage,
  text: z.string().transform((value) => value.trim()).pipe(z.string().min(1).max(NOTE_LIMITS.text)),
  x: unit,
  y: unit,
});
export type NoteInput = z.infer<typeof noteInput>;

export type PublicNote = Readonly<{ id: string; page: string; text: string; x: number; y: number; mine: boolean }>;

/** The header a browser sends to say which notes are its own. A random 32 to 64 character token. */
export const OWNER_HEADER = "x-note-owner";
const ownerToken = z.string().regex(/^[0-9a-zA-Z]{32,64}$/);

/** The stored form of a browser's token, or null when the request carries none that is usable. */
export function ownerHashOf(headers: Headers): string | null {
  const token = ownerToken.safeParse(headers.get(OWNER_HEADER));
  return token.success ? createHash("sha256").update(token.data).digest("hex") : null;
}
