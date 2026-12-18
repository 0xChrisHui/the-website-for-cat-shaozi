import { noteId, ownerHashOf } from "@/features/public/story/notes-model";
import { deleteOwnNote } from "@/features/public/story/notes";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

/** A browser removes a note it wrote. A note that is already gone counts as removed. */
export async function DELETE(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const id = noteId.safeParse((await params).noteId);
  const owner = ownerHashOf(request.headers);
  if (!id.success || !owner) return new Response(null, { status: 400, headers });
  try {
    await deleteOwnNote(id.data, owner);
    return new Response(null, { status: 204, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
