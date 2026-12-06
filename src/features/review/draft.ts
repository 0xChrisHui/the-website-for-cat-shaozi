import "server-only";

import { lockExportScope } from "@/features/foundation/private-export";
import { withWebsiteDb } from "@/lib/supabase/database";
import { z } from "zod";
import { draftBinding, ReviewConflict, ReviewPreparationRequired } from "./approve";
import { draftToken, inboxMetadata } from "./inbox-policy";
import { readRealPreparation } from "./mail-preparation";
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
    const submission = await findSubmission(db, scope, submissionId, true);
    if (!submission) throw new ReviewConflict();
    const items = await readReviewItems(db, submissionId, true);
    const item = items.find(({ id }) => id === itemId);
    if (!item || item.version_id !== versionId || item.draft_version !== revision || draftToken(item) !== token ||
        item.withdrawn_at || item.approval || item.historical_approval) throw new ReviewConflict();

    const diaryField = form.get("diary");
    const diaryText = copy(64_000).parse(item.kind === "diary" ? diaryField : diaryField ?? "");
    if (item.kind === "photo" && diaryText) {
      const live = items.filter((entry) => !entry.withdrawn_at);
      if (live.some((entry) => entry.kind === "diary")) throw new ReviewConflict();

      const setup = await readRealPreparation(db, submissionId, submission.received_at);
      if (setup.active || setup.status === "needs_attention" || setup.missingPhotos(items)) {
        throw new ReviewPreparationRequired();
      }
      // A new submission-wide diary cannot inherit broader visibility than its source.
      const publicView = live.every((entry) => {
        const { restrictions } = inboxMetadata(entry, setup.metadata(entry.position), setup.found);
        return entry.exclusion === "none" && !restrictions.site && !restrictions.uncertain &&
          (entry.rights?.public_view ?? entry.version_number === 1);
      });
      const { rows: [diary] } = await db.query<{ item_id: string }>(`
        with diary as (
          insert into items (submission_id,position,kind)
          select $1,coalesce(max(position) + 1,0),'diary' from items where submission_id=$1
          returning id
        )
        insert into item_versions (item_id,version,local_date,diary_text)
        select id,1,$2,$3 from diary returning item_id
      `, [submissionId, localDate, diaryText]);
      if (!diary) throw new ReviewConflict();
      await db.query("insert into item_usage_rights (item_id,public_view,private_export) values ($1,$2,false)",
        [diary.item_id, publicView]);
    }
    // Touch the current version even for copy-only edits so its xmin changes with the display row.
    await db.query("update item_versions set local_date=$2, diary_text=$3 where id=$1",
      [versionId, localDate, item.kind === "diary" ? diaryText : item.diary_text]);
    await db.query(`
      insert into item_version_display (version_id,title,caption) values ($1,$2,$3)
      on conflict (version_id) do update set title=excluded.title, caption=excluded.caption
    `, [versionId, title, caption]);
  });
}
