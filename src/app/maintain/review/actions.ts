"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { sameOrigin } from "@/features/foundation/samples";
import { approveInbox, approveSubmission, ReviewConflict, ReviewPreparationRequired } from "@/features/review/approve";
import { saveInboxEdits } from "@/features/review/bulk";
import { changeAutoApproval } from "@/features/review/auto-settings";
import { withWebsiteDb } from "@/lib/supabase/database";
import type { ContentItem } from "./row-editor";
import type { InboxBinding } from "@/features/review/inbox-policy";
import { readReviewForm } from "@/features/review/photo-decision";
import { prepareReviewSample } from "@/features/review/sample";
import { changeRealPreparation, retryInboxDisplays, retryInboxIntake } from "@/features/review/real-preparation";
import { reviewScope } from "@/features/review/store";
import { inboxHref, legacyReviewHref, type InboxQuery } from "./query";
import { withdrawSubmission } from "@/features/review/withdraw";

async function requireReviewAction() {
  if (!sameOrigin(await headers()) || !(await reviewScope())) notFound();
}

export async function prepareSample() {
  await requireReviewAction();
  await prepareReviewSample();
  revalidatePath("/maintain");
  redirect("/maintain");
}

export async function confirmReview(submissionId: string, requestId: string, drafts: unknown, form: FormData) {
  await requireReviewAction();
  if (!z.uuid().safeParse(submissionId).success) notFound();
  const path = legacyReviewHref(submissionId);
  try {
    await approveSubmission({
      submissionId, requestId,
      decisions: readReviewForm(form),
    }, drafts);
  } catch (error) {
    if (!(error instanceof ReviewConflict || error instanceof z.ZodError)) throw error;
    redirect(path + "&status=conflict");
  }
  redirect(path + "&status=confirmed");
}

export async function withdrawReview(submissionId: string) {
  await requireReviewAction();
  try {
    await withdrawSubmission(submissionId);
  } catch (error) {
    if (!(error instanceof ReviewConflict)) throw error;
    notFound();
  }
  redirect(legacyReviewHref(submissionId));
}


export async function prepareRealItem(submissionId: string, itemId: string, versionId: string) {
  await updatePreparation(submissionId, itemId, versionId, { kind: "prepare" });
}

export async function saveRealItem(submissionId: string, itemId: string, versionId: string, draft: unknown, form: FormData) {
  await updatePreparation(submissionId, itemId, versionId, {
    kind: "save", draft, date: form.get("date"), publicView: form.get("site") === "on",
    privateExport: form.get("zip") === "on", arweave: form.get("archive") === "on", nft: form.get("mint") === "on",
  });
}

async function updatePreparation(submissionId: string, itemId: string, versionId: string,
  change: Parameters<typeof changeRealPreparation>[2],
) {
  await requireReviewAction();
  if (!z.uuid().safeParse(submissionId).success) notFound();
  const path = legacyReviewHref(submissionId);
  try {
    await changeRealPreparation(submissionId, { itemId, versionId }, change);
  } catch (error) {
    if (!(error instanceof ReviewConflict || error instanceof z.ZodError)) throw error;
    redirect(path + "&status=setup-conflict");
  }
  redirect(path + (change.kind === "prepare" ? "&status=preparing" : "&status=setup-saved"));
}

async function updateInbox(query: InboxQuery, submissionId: string, status: string, apply: () => Promise<unknown>) {
  await requireReviewAction();
  const target = "submission-" + submissionId;
  try {
    await apply();
  } catch (error) {
    if (!(error instanceof ReviewConflict || error instanceof z.ZodError)) throw error;
    redirect(inboxHref(query, error instanceof ReviewPreparationRequired ? "blocked" : "conflict", target));
  }
  redirect(inboxHref(status === "withdrawn" ? { ...query, state: "all", page: 1 } : query, status, target));
}

export async function applyRecord(submissionId: string, binding: InboxBinding[], items: ContentItem[], form: FormData, approve: boolean) {
  await requireReviewAction();
  try {
    const edits = items.flatMap((item) => {
      if (!item.editable) return [];
      const field = (key: "date" | "title" | "caption" | "tags" | "diary") => {
        const raw = form.get(item.id + "/" + key);
        return typeof raw === "string" ? raw : item[key];
      };
      const tags = field("tags");
      const replacement = form.get(item.id + "/replacement");
      const date = field("date"), title = field("title"), caption = field("caption"), diary = field("diary");
      if (date === item.date && title === item.title && caption === item.caption && diary === item.diary &&
          tags === item.tags && !replacement) return [];
      return [{ itemId: item.id, date, title, caption,
        ...(item.hasDiary ? { diary } : {}), tags: tags === item.tags ? item.tagValues : [...new Set(tags.split(/[,，、]/).map((tag) => tag.trim()).filter(Boolean))],
        ...(typeof replacement === "string" && replacement ? { replacement } : {}),
      }];
    });
    if (!approve && !edits.length) return { ok: false, message: "没有需要保存的改动。" };
    await saveInboxEdits(submissionId, binding, edits, approve);
    return { ok: true, message: approve ? "已确认审核。" :
      form.get("revision") === "1" ? "已保存修订，等待审核。" : "已保存待审。" };
  } catch (error) {
    if (error instanceof ReviewPreparationRequired) return { ok: false, message: error.message || "请先处理原件或预览问题。" };
    if (error instanceof ReviewConflict || error instanceof z.ZodError) {
      return { ok: false, message: "操作未保存。请核对当前版本和填写内容。" };
    }
    throw error;
  }
}

export async function submitRecord(query: InboxQuery, submissionId: string, binding: InboxBinding[], items: ContentItem[], form: FormData) {
  const approve = form.get("intent") === "approve";
  const result = await applyRecord(submissionId, binding, items, form, approve);
  redirect(inboxHref(query, !result.ok ? "conflict" : approve ? "confirmed" : form.get("revision") === "1" ? "revised" : "saved"));
}

export async function setAutoApproval(query: InboxQuery, enabled: boolean) {
  await requireReviewAction();
  const scope = await reviewScope();
  if (!scope?.ready || scope.sample || typeof enabled !== "boolean" || (enabled && !scope.sender)) notFound();
  await withWebsiteDb((db) => changeAutoApproval(db, enabled, scope.sender ?? ""));
  redirect(inboxHref(query, enabled ? "auto-started" : "auto-stopped"));
}

export async function confirmInbox(query: InboxQuery, submissionId: string, binding: InboxBinding[]) {
  await updateInbox(query, submissionId, "confirmed", () => approveInbox(submissionId, binding));
}

export async function retryInbox(query: InboxQuery, submissionId: string, binding?: { itemId: string; versionId: string }) {
  await updateInbox(query, submissionId, "preparing", () => binding
    ? retryInboxDisplays(submissionId, [binding], true) : retryInboxIntake(submissionId));
}

export async function withdrawInbox(query: InboxQuery, submissionId: string) {
  await updateInbox(query, submissionId, "withdrawn", () => withdrawSubmission(submissionId));
}
