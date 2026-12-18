import "server-only";

import { queryRows, withWebsiteDb } from "@/lib/supabase/database";
import { NOTE_LIMITS, type NoteInput, type PublicNote } from "./notes-model";

type NoteRow = { id: string; page: string; body: string; x: number; y: number; mine: boolean };

/** Every note, oldest first, with whether the asking browser wrote it. The owner hash itself never leaves here. */
export async function readNotes(owner: string | null): Promise<PublicNote[]> {
  const rows = await withWebsiteDb((db) => queryRows<NoteRow>(
    db,
    `select id, page, body, x, y, (owner_hash = $1::text) as mine
       from (select * from story_notes order by created_at desc limit $2::int) recent
      order by created_at, id`,
    [owner ?? "", NOTE_LIMITS.read],
  ));
  return rows.map(({ id, page, body, x, y, mine }) => ({ id, page, text: body, x, y, mine }));
}

/** Stores a note. Sending the same note again is harmless. Returns false when a limit was reached. */
export async function addNote(note: NoteInput, owner: string): Promise<boolean> {
  return withWebsiteDb(async (db) => {
    const { rowCount } = await db.query(
      `insert into story_notes (id, page, body, x, y, owner_hash)
       select $1::text, $2::text, $3::text, $4::real, $5::real, $6::text
        where (select count(*) from story_notes where owner_hash = $6::text) < $7::int
          and (select count(*) from story_notes where page = $2::text) < $8::int
       on conflict (id) do nothing`,
      [note.id, note.page, note.text, note.x, note.y, owner, NOTE_LIMITS.perOwner, NOTE_LIMITS.perPage],
    );
    if (rowCount) return true;
    const { rows } = await db.query("select 1 from story_notes where id = $1 and owner_hash = $2", [note.id, owner]);
    return rows.length > 0;
  });
}

/** Removes a note that belongs to this browser. Anything else is left alone. */
export async function deleteOwnNote(id: string, owner: string): Promise<boolean> {
  return withWebsiteDb(async (db) => {
    const { rowCount } = await db.query("delete from story_notes where id = $1 and owner_hash = $2", [id, owner]);
    return Boolean(rowCount);
  });
}

export type ManagedNote = Readonly<{ id: string; page: string; text: string; createdAt: string }>;

/** The maintainer's view: every note, newest first. */
export async function listAllNotes(): Promise<ManagedNote[]> {
  const rows = await withWebsiteDb((db) => queryRows<{ id: string; page: string; body: string; created_at: Date }>(
    db, "select id, page, body, created_at from story_notes order by created_at desc, id limit 1000",
  ));
  return rows.map((row) => ({ id: row.id, page: row.page, text: row.body, createdAt: new Date(row.created_at).toISOString() }));
}

/** The maintainer removes any note. */
export async function deleteNoteById(id: string): Promise<void> {
  await withWebsiteDb((db) => db.query("delete from story_notes where id = $1", [id]));
}
