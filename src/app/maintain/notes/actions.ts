"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { sameOrigin } from "@/features/foundation/samples";
import { noteId } from "@/features/public/story/notes-model";
import { deleteNoteById } from "@/features/public/story/notes";
import { requireMaintainer } from "@/lib/supabase/server";

/** The maintainer removes any word a visitor left. */
export async function removeNote(form: FormData) {
  if (!sameOrigin(await headers()) || !(await requireMaintainer())) notFound();
  const id = noteId.safeParse(form.get("id"));
  if (!id.success) notFound();
  await deleteNoteById(id.data);
  revalidatePath("/maintain/notes");
}
