import { NOTE_LIMITS, noteInput, ownerHashOf } from "@/features/public/story/notes-model";
import { addNote, readNotes } from "@/features/public/story/notes";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const reply = (status: number, body?: unknown) => body === undefined
  ? new Response(null, { status, headers })
  : Response.json(body, { status, headers });

/** Every note left on the Story, flagged with the ones this browser wrote. A failed read shows no notes, never an error. */
export async function GET(request: Request) {
  try {
    return reply(200, { notes: await readNotes(ownerHashOf(request.headers)) });
  } catch {
    return reply(200, { notes: [] });
  }
}

/** Leaves a note. Sending the same note twice keeps one. */
export async function POST(request: Request) {
  const owner = ownerHashOf(request.headers);
  if (!owner) return reply(400);
  const raw = await request.text().catch(() => "");
  if (!raw || raw.length > NOTE_LIMITS.bodyBytes) return reply(400);
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return reply(400); }
  const note = noteInput.safeParse(json);
  if (!note.success) return reply(400);
  try {
    return await addNote(note.data, owner) ? reply(201) : reply(429);
  } catch {
    return reply(503);
  }
}
