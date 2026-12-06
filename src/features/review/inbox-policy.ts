import { createHash } from "node:crypto";
import type { RestrictionFlags } from "@/features/intake/mail-restrictions";
import type { ReviewItem } from "./review-rows";

export function inboxRights(item: ReviewItem, restrictions: RestrictionFlags) {
  if (item.withdrawn_at || item.approval || item.historical_approval || item.exclusion === "ambiguous" ||
      restrictions.uncertain || (item.kind === "diary" && !item.diary_text?.trim())) return null;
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
  const localDate = item.local_date ?? (item.review_revision === 0 ? metadata.date : null);
  if (!rights) return null;
  const { publicView, privateExport, arweave, nft } = rights;
  const snapshot = (localDate ?? "") + "/" + [publicView, privateExport, arweave, nft].map(Number).join("");
  return { ...rights, localDate, snapshot };
}

export function draftToken(item: ReviewItem) {
  return createHash("sha256").update(JSON.stringify([
    item.local_date, item.title, item.caption, item.diary_text, item.exclusion,
    item.rights?.public_view, item.rights?.private_export, item.rights?.arweave, item.rights?.nft,
  ])).digest("hex");
}

export type InboxBinding = [itemId: string, versionId: string, revision: number, token: string, decision: string | null];

export function bindInboxItem(item: ReviewItem, metadata: Metadata): InboxBinding {
  return [item.id, item.version_id, item.review_revision, draftToken(item), inboxPlan(item, metadata)?.snapshot ?? null];
}
