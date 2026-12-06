import "server-only";

import { lockExportScope } from "@/features/foundation/private-export";
import { withWebsiteDb } from "@/lib/supabase/database";
import { z } from "zod";
import { draftBinding, ReviewConflict } from "./approve";
import { draftToken } from "./inbox-policy";
import { findSubmission, readReviewItems, reviewScope } from "./store";

const date = z.iso.date().refine((value) => !value.startsWith("0000-"));
export const optionalDraftDate = z.union([z.literal("").transform(() => null), date]);
const copy = (limit: number) => z.string().max(limit).transform((value) => value.trim() ? value : null);

export async function saveReviewDraft(submissionId: string, binding: unknown, form: FormData) {
  const scope = await reviewScope();
  if (!scope?.ready || !z.uuid().safeParse(submissionId).success) throw new ReviewConflict();
  const [itemId, versionId, revision, token] = draftBinding.parse(binding);
  const localDate = optionalDraftDate.parse(form.get("date"));
  const title = copy(200).parse(form.get("title"));
  const caption = copy(4000).parse(form.get("caption"));

  await withWebsiteDb(async (db) => {
    await lockExportScope(db, scope.sample?.runId ?? null);
    if (!await findSubmission(db, scope, submissionId, true)) throw new ReviewConflict();
    const item = (await readReviewItems(db, submissionId, true)).find(({ id }) => id === itemId);
    if (!item || item.version_id !== versionId || item.draft_version !== revision || draftToken(item) !== token ||
        item.withdrawn_at || item.approval || item.historical_approval) throw new ReviewConflict();

    const diaryText = item.kind === "diary" ? copy(64_000).parse(form.get("diary")) : item.diary_text;
    // Touch the current version even for copy-only edits so its xmin changes with the display row.
    await db.query("update item_versions set local_date=$2, diary_text=$3 where id=$1",
      [versionId, localDate, diaryText]);
    await db.query(`
      insert into item_version_display (version_id,title,caption) values ($1,$2,$3)
      on conflict (version_id) do update set title=excluded.title, caption=excluded.caption
    `, [versionId, title, caption]);
  });
}
