import "server-only";
import { z } from "zod";
import { withExportMutation } from "@/features/foundation/private-export";
import { withWebsiteDb } from "@/lib/supabase/database";
import { approveInbox, approveLockedInbox, inboxBinding, ReviewConflict } from "./approve";
import { writeReviewDraft } from "./draft";
import { bindInboxItem, inboxMetadata } from "./inbox-policy";
import { readRealPreparation } from "./mail-preparation";
import { attachPhotoReplacement } from "./photo-replacement";
import { findSubmission, readReviewItems, reviewScope, type ReviewItem } from "./store";

const inboxEdit = z.object({
  itemId: z.uuid(), date: z.string().max(10), title: z.string().max(200),
  caption: z.string().max(4000), diary: z.string().max(64_000).optional(),
  tags: z.array(z.string().max(200)).max(100), replacement: z.uuid().optional(),
}).strict();
export type InboxEdit = z.infer<typeof inboxEdit>;

export async function saveInboxEdits(submissionId: string, binding: unknown, input: unknown, approve: boolean) {
  const edits = z.array(inboxEdit).max(101).parse(input);
  if (approve && !edits.length) return approveInbox(submissionId, binding);
  const scope = await reviewScope();
  if (!scope?.ready || !z.uuid().safeParse(submissionId).success || !edits.length ||
      new Set(edits.map((edit) => edit.itemId)).size !== edits.length) throw new ReviewConflict();
  const versions = inboxBinding.parse(binding);
  await withWebsiteDb((db) => withExportMutation(db, scope.sample?.runId ?? null, async () => {
    const submission = await findSubmission(db, scope, submissionId, true);
    if (!submission) throw new ReviewConflict();
    const items = await readReviewItems(db, submissionId, true);
    const setup = await readRealPreparation(db, submissionId, submission.received_at);
    const bind = (item: ReviewItem) => bindInboxItem(item, inboxMetadata(item, setup.metadata(item.position), setup.found));
    const live = items.filter((item) => !item.withdrawn_at);
    if (live.length !== versions.length || live.some((item, index) =>
      bind(item).some((field, n) => field !== versions[index]?.[n]))) throw new ReviewConflict();

    let addedDiary = false;
    for (const edit of edits) {
      const item = live.find((entry) => entry.id === edit.itemId);
      if (!item) throw new ReviewConflict();
      if (item.kind === "photo" && edit.diary?.trim()) {
        if (addedDiary) throw new ReviewConflict();
        addedDiary = true;
      }
      await writeReviewDraft(db, submissionId, submission.received_at, items, item, edit);
      if (edit.replacement && !await attachPhotoReplacement(db, item, edit.replacement)) throw new ReviewConflict();
    }
    let exportChanged = false;
    if (approve) {
      // Re-read our own writes, including a new privately authored diary or bound replacement.
      const saved = await readReviewItems(db, submissionId);
      exportChanged = await approveLockedInbox(db, saved, setup, saved.filter((item) => !item.withdrawn_at).map(bind), Boolean(scope.sample));
    }
    return { value: undefined, exportChanged };
  }));
}
