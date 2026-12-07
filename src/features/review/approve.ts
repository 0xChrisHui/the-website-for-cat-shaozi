import "server-only";

import { enqueueApprovedPhoto, readPhotoSettings } from "@/features/foundation/photo-approval";
import { withExportMutation } from "@/features/foundation/private-export";
import { readSiteEnv } from "@/lib/env";
import { approvalSchema, reviewDecisionSchema, type ApprovalSnapshot, type ReviewDecision } from "@/lib/contracts/review";
import { withWebsiteDb } from "@/lib/supabase/database";
import { z } from "zod";
import type { PoolClient } from "pg";
import { displayKey, sampleDisplayKey } from "@/features/public/media-key";
import { readRealPreparation, readReviewBlob } from "./mail-preparation";
import { draftToken, inboxMetadata, inboxPlan } from "./inbox-policy";
import { writeInboxApproval } from "./inbox-write";
import { approveMetadataRevision } from "./metadata-revision";
import { approvePhotoReplacement, replacementReady } from "./photo-replacement";
import { testPhotoReview } from "./photo-decision";
import { canPublish, findSubmission, readReviewItems, reviewScope, type ReviewItem } from "./store";

export class ReviewConflict extends Error {}
export class ReviewPreparationRequired extends ReviewConflict {}

const draftFields = [z.uuid(), z.uuid(), z.string().regex(/^[0-9]{1,10}$/), z.hash("sha256")] as const;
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
          revision === item.draft_version && token === draftToken(item))) throw new ReviewConflict();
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

const inboxDecision = z.union([z.uuid(), z.string().regex(/^(?:\d{4}-\d{2}-\d{2})?\/[01]{4}$/)]).nullable();
export const inboxBinding = z.array(z.tuple([...draftFields, inboxDecision])).min(1).max(101);

export async function approveInbox(submissionId: string, binding: unknown) {
  const scope = await reviewScope();
  if (!scope?.ready || !z.uuid().safeParse(submissionId).success) throw new ReviewConflict();
  const versions = inboxBinding.parse(binding);
  const sample = Boolean(scope.sample);

  return withWebsiteDb((db) => withExportMutation(db, scope.sample?.runId ?? null, async () => {
    const submission = await findSubmission(db, scope, submissionId, true);
    if (!submission) throw new ReviewConflict();
    const current = await readReviewItems(db, submissionId, true);
    const setup = await readRealPreparation(db, submissionId, submission.received_at);
    const exportChanged = await approveLockedInbox(db, current, setup, versions, sample);
    return { value: undefined, exportChanged };
  }));
}

export async function approveLockedInbox(db: PoolClient, current: ReviewItem[], setup: Awaited<ReturnType<typeof readRealPreparation>>,
  versions: z.infer<typeof inboxBinding>, sample: boolean,
) {
  const items = current.filter((item) => !item.withdrawn_at);
  if (items.length !== versions.length || items.some((item, index) =>
    versions[index]?.[0] !== item.id || versions[index]?.[1] !== item.version_id)) throw new ReviewConflict();

  if (setup.active || setup.status === "needs_attention" || setup.missingPhotos(current)) throw new ReviewPreparationRequired();

  let replayed = false;
  const revisions: ReviewItem[] = [];
  const plans = items.flatMap((item, index) => {
    const [, , version, token, snapshot] = versions[index]!;
    if (item.approval && !item.pending_revision && !item.pending_replacement_id && snapshot &&
        (snapshot === item.approved_revision_id || snapshot === item.approved_replacement_id)) {
      replayed = true;
      return [];
    }
    if (version !== item.draft_version) throw new ReviewConflict();
    if (item.approval && (item.pending_revision || item.pending_replacement_id)) {
      const approval = item.approval;
      // A deliberately empty diary can be approved. The public projection omits it.
      const publishAllowed = item.kind === "diary"
        ? !item.withdrawn_at && item.exclusion === "none" && item.rights?.public_view === true
        : canPublish(item, sample);
      if (token !== draftToken(item) || snapshot !== (item.pending_revision?.id ?? item.pending_replacement_id)) throw new ReviewConflict();
      const { restrictions } = inboxMetadata(item, setup.metadata(item.position), setup.found);
      if (item.exclusion === "ambiguous" || restrictions.uncertain ||
          (approval.published && (!publishAllowed || restrictions.site)) ||
          (approval.private_export && (!item.rights?.private_export || restrictions.zip))) throw new ReviewConflict();
      revisions.push(item);
      return [];
    }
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
  if (!plans.length && !revisions.length && !replayed) throw new ReviewConflict();

  for (const { item, plan } of plans) {
    if ((plan.publicView || plan.privateExport) && item.kind === "photo" && item.exclusion === "none") {
      const ready = sample ? item.processed_media_ref === sampleDisplayKey : setup.displayReady(item) &&
        await readReviewBlob(displayKey(item.id, item.version_id)).catch(() => null);
      if (!ready) throw new ReviewPreparationRequired();
    }
  }
  for (const item of [...plans.map((entry) => entry.item), ...revisions]) {
    if (!await replacementReady(item, sample)) {
      throw new ReviewPreparationRequired("替换图片暂时无法读取，请重试或重新选择图片。");
    }
  }
  for (const { item, plan } of plans) {
    await writeInboxApproval(db, item, plan, sample);
    if (item.pending_replacement_id && !await approvePhotoReplacement(db, item)) throw new ReviewConflict();
  }
  for (const item of revisions) {
    if (item.pending_revision && !await approveMetadataRevision(db, item, item.pending_revision)) throw new ReviewConflict();
    if (item.pending_replacement_id && !await approvePhotoReplacement(db, item)) throw new ReviewConflict();
  }
  const exportChanged = plans.some(({ plan }) => plan.privateExport) ||
    revisions.some((item) => item.pending_revision && item.approval?.private_export);
  return exportChanged;
}
