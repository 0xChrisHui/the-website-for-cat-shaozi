import "server-only";

import { enqueueApprovedPhoto, readPhotoSettings } from "@/features/foundation/photo-approval";
import { withExportMutation } from "@/features/foundation/private-export";
import { readSiteEnv } from "@/lib/env";
import { approvalSchema, reviewDecisionSchema, type ApprovalSnapshot, type ReviewDecision } from "@/lib/contracts/review";
import { withWebsiteDb } from "@/lib/supabase/database";
import { z } from "zod";
import { displayKey, sampleDisplayKey } from "@/features/public/media-key";
import { readRealPreparation, readReviewBlob } from "./mail-preparation";
import { draftToken, inboxMetadata, inboxPlan } from "./inbox-policy";
import { writeInboxApproval } from "./inbox-write";
import { testPhotoReview } from "./photo-decision";
import { canPublish, findSubmission, readReviewItems, reviewScope } from "./store";

export class ReviewConflict extends Error {}
export class ReviewPreparationRequired extends ReviewConflict {}

const draftFields = [z.uuid(), z.uuid(), z.number().int().nonnegative(), z.hash("sha256")] as const;
export const draftBinding = z.tuple(draftFields);

export async function approveSubmission(input: ReviewDecision, bindings?: unknown): Promise<ApprovalSnapshot[]> {
  const scope = await reviewScope();
  if (!scope?.ready) throw new ReviewConflict();
  const { submissionId, decisions } = reviewDecisionSchema.parse(input);
  if (new Set(decisions.map(({ itemId }) => itemId)).size !== decisions.length) throw new ReviewConflict();
  const drafts = bindings === undefined ? undefined : z.array(draftBinding).parse(bindings);

  return withWebsiteDb((db) => withExportMutation(db, scope.sample?.runId ?? null, async () => {
    const submission = await findSubmission(db, scope, submissionId, true);
    if (!submission) throw new ReviewConflict();

    const items = await readReviewItems(db, submissionId, true);
    const preparation = !scope.sample && submission.received_at
      ? await readRealPreparation(db, submissionId, submission.received_at) : null;
    const result: ApprovalSnapshot[] = [];
    let exportChanged = false;
    for (const decision of decisions) {
      const item = items.find(({ id }) => id === decision.itemId);
      if (!item || item.version_id !== decision.versionId || item.withdrawn_at) throw new ReviewConflict();
      if (item.historical_approval && !item.approval) throw new ReviewConflict();
      if (drafts && !drafts.some(([id, version, revision, token]) => id === item.id && version === item.version_id &&
          revision === item.review_revision && token === draftToken(item))) throw new ReviewConflict();
      const restrictions = preparation?.metadata(item.position).restrictions;
      if (!item.approval && restrictions && (
        restrictions.uncertain || (restrictions.site && decision.publicView) ||
        (restrictions.chain && (decision.arweave || decision.nft)) || (restrictions.nft && decision.nft)
      )) throw new ReviewConflict();
      if (decision.publicView && !canPublish(item, Boolean(scope.sample))) throw new ReviewConflict();

      if (decision.arweave || decision.nft || decision.recipientConfigVersion) {
        const environment = readSiteEnv().environment;
        if (!testPhotoReview(environment, scope.sample) ||
            item.kind !== "photo" || !decision.publicView || !decision.arweave || !item.rights?.arweave ||
            (decision.nft ? !item.rights.nft || !decision.recipientConfigVersion ||
              (await readPhotoSettings(db))?.recipientVersion !== decision.recipientConfigVersion :
              Boolean(decision.recipientConfigVersion))) throw new ReviewConflict();
      }

      const previous = item.approval;
      if (previous) {
        if (previous.source !== "manual" || previous.public_view !== decision.publicView ||
            previous.published !== decision.publicView || previous.arweave !== decision.arweave || previous.nft !== decision.nft ||
            (previous.recipient_config_version ?? undefined) !== decision.recipientConfigVersion) throw new ReviewConflict();
        result.push(approvalSchema.parse({ ...decision, approvedAt: previous.approved_at, source: "manual" }));
        continue;
      }

      const privateExport = item.exclusion !== "ambiguous" && !restrictions?.zip && item.rights?.private_export === true;
      const permanent = decision.arweave;
      const saved = await db.query<{ approved_at: Date }>(`
        insert into approvals (item_id, version_id, source, published, public_view, private_export
          ${permanent ? ", arweave, nft, recipient_config_version" : ""})
        values ($1, $2, 'manual', $3, $3, $4 ${permanent ? ", true, $5, $6" : ""})
        returning approved_at
      `, [decision.itemId, decision.versionId, decision.publicView, privateExport,
        ...(permanent ? [decision.nft, decision.recipientConfigVersion ?? null] : [])]);
      const approvedAt = saved.rows[0]?.approved_at;
      if (!approvedAt) throw new ReviewConflict();
      exportChanged ||= privateExport;
      if (decision.arweave) await enqueueApprovedPhoto(db, decision.itemId, decision.versionId);
      result.push(approvalSchema.parse({ ...decision, approvedAt: approvedAt.toISOString(), source: "manual" }));
    }
    return { value: result, exportChanged };
  }));
}

const inboxBinding = z.array(z.tuple([...draftFields, z.string().regex(/^(?:\d{4}-\d{2}-\d{2})?\/[01]{4}$/).nullable()])).min(1).max(100);

export async function approveInbox(submissionId: string, binding: unknown) {
  const scope = await reviewScope();
  if (!scope?.ready || !z.uuid().safeParse(submissionId).success) throw new ReviewConflict();
  const versions = inboxBinding.parse(binding);
  const sample = Boolean(scope.sample);

  return withWebsiteDb((db) => withExportMutation(db, scope.sample?.runId ?? null, async () => {
    const submission = await findSubmission(db, scope, submissionId, true);
    if (!submission) throw new ReviewConflict();
    const current = await readReviewItems(db, submissionId, true);
    const items = current.filter((item) => !item.withdrawn_at);
    if (items.length !== versions.length || items.some((item, index) =>
      versions[index]?.[0] !== item.id || versions[index]?.[1] !== item.version_id ||
      versions[index]?.[2] !== item.review_revision)) throw new ReviewConflict();

    const setup = await readRealPreparation(db, submissionId, submission.received_at);
    if (setup.active || setup.status === "needs_attention" || setup.missingPhotos(current)) throw new ReviewPreparationRequired();

    let replayed = false;
    const plans = items.flatMap((item, index) => {
      const [, , , token, snapshot] = versions[index]!;
      if (item.approval) {
        if (snapshot === null) {
          if (token !== draftToken(item)) throw new ReviewConflict();
          return [];
        }
        const [date, flags] = snapshot.split("/");
        if (item.approval.source !== "manual" || item.approval.arweave || item.approval.nft ||
            item.approval.public_view !== (flags?.[0] === "1") ||
            item.approval.private_export !== (flags?.[1] === "1") ||
            (item.local_date ?? "") !== date) throw new ReviewConflict();
        replayed = true;
        return [];
      }

      const metadata = inboxMetadata(item, setup.metadata(item.position), setup.found);
      const plan = inboxPlan(item, metadata);
      if (token !== draftToken(item) || (plan?.snapshot ?? null) !== snapshot) throw new ReviewConflict();
      return plan ? [{ item, plan }] : [];
    });
    if (!plans.length && !replayed) throw new ReviewConflict();

    for (const { item, plan } of plans) {
      if ((plan.publicView || plan.privateExport) && item.kind === "photo" && item.exclusion === "none") {
        const ready = sample ? item.processed_media_ref === sampleDisplayKey : setup.displayReady(item) &&
          await readReviewBlob(displayKey(item.id, item.version_id)).catch(() => null);
        if (!ready) throw new ReviewPreparationRequired();
      }
    }
    for (const { item, plan } of plans) await writeInboxApproval(db, item, plan, sample);
    const exportChanged = plans.some(({ plan }) => plan.privateExport);
    return { value: undefined, exportChanged };
  }));
}
