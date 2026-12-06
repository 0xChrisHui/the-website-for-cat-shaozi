import "server-only";

import { lockExportScope } from "@/features/foundation/private-export";
import { withWebsiteDb } from "@/lib/supabase/database";
import { z } from "zod";
import type { PoolClient } from "pg";
import type { ReviewItem } from "./store";
import { draftBinding, ReviewConflict, ReviewPreparationRequired } from "./approve";
import { draftToken } from "./inbox-policy";
import { readRealPreparation } from "./mail-preparation";
import { saveMetadataRevision } from "./metadata-revision";
import { findSubmission, readReviewItems, reviewScope } from "./store";

const date = z.iso.date().refine((value) => !value.startsWith("0000-"));
export const optionalDraftDate = z.union([z.literal("").transform(() => null), date]);
const copy = (limit: number) => z.string().max(limit).transform((value) => value.trim() ? value : null);

export async function saveReviewDraft(submissionId: string, binding: unknown, form: FormData) {
  const scope = await reviewScope();
  if (!scope?.ready || !z.uuid().safeParse(submissionId).success) throw new ReviewConflict();
  const [itemId, versionId, revision, token] = draftBinding.parse(binding);
  await withWebsiteDb(async (db) => {
    await lockExportScope(db, scope.sample?.runId ?? null);
    const submission = await findSubmission(db, scope, submissionId, true);
    if (!submission) throw new ReviewConflict();
    const items = await readReviewItems(db, submissionId, true);
    const item = items.find(({ id }) => id === itemId);
    if (!item || item.version_id !== versionId || item.draft_version !== revision || draftToken(item) !== token ||
        item.withdrawn_at || (!item.approval && item.historical_approval)) throw new ReviewConflict();

    await writeReviewDraft(db, submissionId, submission.received_at, items, item, {
      date: form.get("date"), title: form.get("title"), caption: form.get("caption"),
      diary: form.get("diary"), tags: form.has("tags") ? form.getAll("tags") : undefined,
    });
  });
}

function parseReviewTags(input: unknown) {
  const values = z.array(z.string().trim().max(200)).max(100).parse(input);
  const tags = [...new Set(values.filter(Boolean))];
  return tags.length ? tags : null;
}

export async function writeReviewDraft(db: PoolClient, submissionId: string, receivedAt: Date | string,
  items: ReviewItem[], item: ReviewItem,
  fields: { date: unknown; title: unknown; caption: unknown; diary?: unknown; tags?: unknown },
) {
  if (item.withdrawn_at || (!item.approval && item.historical_approval)) throw new ReviewConflict();
  const localDate = optionalDraftDate.parse(fields.date);
  const title = copy(200).parse(fields.title);
  const caption = copy(4000).parse(fields.caption);
  const diaryText = copy(64_000).parse(item.kind === "diary" ? fields.diary : fields.diary ?? "");
  const tags = fields.tags !== undefined ? parseReviewTags(fields.tags) : (item.pending_revision ?? item).tags;
  if (item.kind === "photo" && diaryText) {
    const live = items.filter((entry) => !entry.withdrawn_at);
    if (live.some((entry) => entry.kind === "diary")) throw new ReviewConflict();

    const setup = await readRealPreparation(db, submissionId, receivedAt);
    if (setup.active || setup.status === "needs_attention" || setup.missingPhotos(items)) {
      throw new ReviewPreparationRequired();
    }
    const { rows: [diary] } = await db.query<{ item_id: string }>(`
      with diary as (
        insert into items (submission_id,position,kind,exclusion)
        select $1,coalesce(max(position) + 1,0),'diary','explicit' from items where submission_id=$1
        returning id
      )
      insert into item_versions (item_id,version,local_date,diary_text)
      select id,1,$2,$3 from diary returning item_id
    `, [submissionId, localDate, diaryText]);
    if (!diary) throw new ReviewConflict();
    // A maintainer-authored diary has no sender grant for publication.
    await db.query("insert into item_usage_rights (item_id,public_view,private_export) values ($1,false,false)",
      [diary.item_id]);
  }
  if (item.approval) {
    await saveMetadataRevision(db, item, {
      local_date: localDate, title, caption, tags, diary_text: item.kind === "diary" ? diaryText : item.diary_text,
    });
    return;
  }
  // Touch the current version even for copy-only edits so its xmin changes with the display row.
  await db.query("update item_versions set local_date=$2, diary_text=$3, tags=$4::jsonb where id=$1",
    [item.version_id, localDate, item.kind === "diary" ? diaryText : item.diary_text, tags ? JSON.stringify(tags) : null]);
  await db.query(`
    insert into item_version_display (version_id,title,caption) values ($1,$2,$3)
    on conflict (version_id) do update set title=excluded.title, caption=excluded.caption
  `, [item.version_id, title, caption]);
}
