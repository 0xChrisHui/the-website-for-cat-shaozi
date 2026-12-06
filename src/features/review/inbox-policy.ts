import { createHash } from "node:crypto";
import type { RestrictionFlags } from "@/features/intake/mail-restrictions";
import type { ReviewItem } from "./review-rows";

export function inboxRights(item: ReviewItem, restrictions: RestrictionFlags) {
  if (item.withdrawn_at || item.approval || item.historical_approval || item.exclusion === "ambiguous" ||
      restrictions.uncertain) return null;
  if (item.kind === "diary" && !item.diary_text?.trim()) {
    return { publicView: false, privateExport: false, arweave: false, nft: false };
  }
  const { rights } = item;
  if (item.exclusion === "explicit") {
    return { publicView: false, privateExport: rights?.private_export === true && !restrictions.zip, arweave: false, nft: false };
  }
  if (item.version_number !== 1 && !rights) return null;
  const photo = item.kind === "photo";
  const publicView = !restrictions.site && (rights?.public_view ?? true);
  const privateExport = !restrictions.zip && (rights?.private_export ?? true);
  const arweave = photo && publicView && !restrictions.chain && (rights?.arweave ?? true);
  const nft = arweave && !restrictions.nft && (rights?.nft ?? true);
  return { publicView, privateExport, arweave, nft };
}

type Metadata = { date: string | null; restrictions: RestrictionFlags };

export function inboxMetadata(item: ReviewItem, entry: Metadata, found: boolean): Metadata {
  return found || item.rights
    ? entry
    : { date: null, restrictions: { ...entry.restrictions, uncertain: true } };
}

export function inboxPlan(item: ReviewItem, metadata: Metadata) {
  const rights = inboxRights(item, metadata.restrictions);
  if (!rights) return null;
  const { publicView, privateExport, arweave, nft } = rights;
  const snapshot = (item.local_date ?? "") + "/" + [publicView, privateExport, arweave, nft].map(Number).join("");
  return { ...rights, snapshot };
}

export function draftToken(item: ReviewItem) {
  return createHash("sha256").update(JSON.stringify([
    item.local_date, item.title, item.caption, item.diary_text, item.tags, item.exclusion,
    item.rights?.public_view, item.rights?.private_export, item.rights?.arweave, item.rights?.nft,
    item.approval, item.pending_revision?.id, item.approved_revision_id, item.processed_media_ref,
    item.pending_replacement_id, item.approved_replacement_id,
  ])).digest("hex");
}

export type InboxBinding = [itemId: string, versionId: string, draftVersion: string, token: string, decision: string | null];

export function bindInboxItem(item: ReviewItem, metadata: Metadata): InboxBinding {
  const decision = item.approval ? item.pending_revision?.id ?? item.pending_replacement_id ?? null
    : inboxPlan(item, metadata)?.snapshot ?? null;
  return [item.id, item.version_id, item.draft_version, draftToken(item), decision];
}
