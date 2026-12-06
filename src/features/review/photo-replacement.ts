import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PoolClient } from "pg";
import sharp from "sharp";
import { z } from "zod";
import { lockExportScope } from "@/features/foundation/private-export";
import { reviewDisplayBlob } from "@/features/intake/review-display";
import { readSiteEnv } from "@/lib/env";
import { withWebsiteDb } from "@/lib/supabase/database";
import { draftToken } from "./inbox-policy";
import { readRealPreparation } from "./mail-preparation";
import { findSubmission, readReviewItems, reviewScope, type ReviewItem, type ReviewScope } from "./store";
import { replacementImage } from "./replacement-image";

export class ReplacementUnavailable extends Error {}
export class ReplacementConflict extends Error {}

const targetSchema = z.object({ submissionId: z.uuid(), itemId: z.uuid(), versionId: z.uuid() });
type Target = z.infer<typeof targetSchema>;

async function authorizedItem(db: PoolClient, scope: ReviewScope, target: Target, lock: boolean) {
  const submission = await findSubmission(db, scope, target.submissionId, lock);
  if (!submission) throw new ReplacementUnavailable();
  const item = (await readReviewItems(db, target.submissionId, lock)).find((row) => row.id === target.itemId);
  if (!item || item.version_id !== target.versionId || item.withdrawn_at || item.exclusion !== "none" ||
      item.kind !== "photo" || (!item.approval && item.historical_approval)) throw new ReplacementUnavailable();
  const setup = await readRealPreparation(db, target.submissionId, submission.received_at);
  if (setup.metadata(item.position).restrictions.uncertain || (!scope.sample && !setup.found && !item.rights)) {
    throw new ReplacementUnavailable();
  }
  return item;
}

async function replacementAccess(target: Target) {
  const scope = await reviewScope();
  if (!scope?.ready || !targetSchema.safeParse(target).success) throw new ReplacementUnavailable();
  return scope;
}

function storage(itemId: string, versionId: string, id: string, sample: boolean) {
  const env = readSiteEnv();
  const key = `memorial/enhanced/${itemId}/${versionId}/${id}`;
  if (env.BLOB_STORE_HOST && env.BLOB_READ_WRITE_TOKEN) {
    const blob = reviewDisplayBlob(env.BLOB_READ_WRITE_TOKEN, env.BLOB_STORE_HOST);
    return {
      read: (signal: AbortSignal) => blob.read(key, signal),
      write: (bytes: Buffer, signal: AbortSignal) => blob.write(key, bytes, signal),
    };
  }
  // Only local synthetic sessions can use a temporary store for their own sandbox.
  if (env.environment !== "development" || !sample) throw new Error("Private replacement storage unavailable");
  const dir = join(tmpdir(), "memorial-review-replacements", env.SUPABASE_PROJECT_REF!, itemId, versionId);
  const path = join(dir, id);
  return {
    read: (signal: AbortSignal) => readFile(path, { signal }),
    async write(bytes: Buffer, signal: AbortSignal) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(path, bytes, { flag: "wx", mode: 0o600, signal });
    },
  };
}

export async function stagePhotoReplacement(target: Target, token: string | null, request: Request) {
  const scope = await replacementAccess(target);
  const check = async (db: PoolClient, lock: boolean) => {
    const item = await authorizedItem(db, scope, target, lock);
    if (!token || draftToken(item) !== token) throw new ReplacementConflict();
    return item;
  };
  // Check before reading the body, then recheck after decoding while holding the review locks.
  await withWebsiteDb((db) => check(db, false));
  const bytes = await replacementImage(request);
  return withWebsiteDb(async (db) => {
    await lockExportScope(db, scope.sample?.runId ?? null);
    const item = await check(db, true);
    const result = await db.query<{id: string}>(`
      insert into review_photo_replacements (item_id,version_id) values ($1,$2) returning id
    `, [target.itemId, target.versionId]);
    const id = result.rows[0]!.id;
    await storage(target.itemId, target.versionId, id, Boolean(scope.sample)).write(bytes, request.signal);
    if (!item.approval) {
      // The worker rechecks for a display row under this same lock. Preserve all draft values and their edit token.
      await db.query("insert into item_version_display (version_id) values ($1) on conflict (version_id) do nothing", [item.version_id]);
    }
    return id;
  });
}

export async function readPrivateReplacement(target: Target, id: string | null, signal: AbortSignal) {
  const scope = await replacementAccess(target);
  if (!z.uuid().safeParse(id).success) return null;
  return withWebsiteDb(async (db) => {
    await authorizedItem(db, scope, target, false);
    const { rowCount } = await db.query(`select 1 from review_photo_replacements where
      item_id=$1 and version_id=$2 and id=$3 and state in ('staged','pending','approved')`, [target.itemId, target.versionId, id]);
    return rowCount ? storage(target.itemId, target.versionId, id!, Boolean(scope.sample)).read(signal) : null;
  });
}

// Called only after the normal public projection has authorized the current version.
export async function approvedReplacementId(itemId: string, versionId: string) {
  return withWebsiteDb(async (db) => (await db.query<{id: string}>(`
    select id from review_photo_replacements where item_id=$1 and version_id=$2 and state='approved'
    order by approved_at desc,id desc limit 1
  `, [itemId, versionId])).rows[0]?.id);
}

export async function readReplacementBytes(itemId: string, versionId: string, id: string, sample: boolean, signal: AbortSignal) {
  try {
    const bytes = await storage(itemId, versionId, id, sample).read(signal);
    return bytes?.length ? bytes : null;
  } catch {
    return null;
  }
}

export async function replacementReady(item: ReviewItem, sample: boolean) {
  if (!item.pending_replacement_id) return true;
  const bytes = await readReplacementBytes(item.id, item.version_id, item.pending_replacement_id, sample, AbortSignal.timeout(15_000));
  if (!bytes) return false;
  try {
    const image = sharp(bytes, { limitInputPixels: 1600 * 1600, failOn: "warning" });
    const metadata = await image.metadata();
    if (metadata.format !== "webp" || (metadata.pages ?? 1) !== 1) return false;
    await image.resize(1, 1).raw().toBuffer();
    return true;
  } catch {
    return false;
  }
}

export async function attachPhotoReplacement(db: PoolClient, item: ReviewItem, id: string) {
  if (item.kind !== "photo" || item.exclusion !== "none" || item.withdrawn_at || !z.uuid().safeParse(id).success) return false;
  if (item.pending_replacement_id === id) return true;
  const binding = [item.id, item.version_id, id];
  const staged = await db.query(`select id from review_photo_replacements where
    item_id=$1 and version_id=$2 and id=$3 and state='staged' for update`, binding);
  if (!staged.rowCount) return false;
  await db.query(`update review_photo_replacements set state='superseded' where
    item_id=$1 and version_id=$2 and state='pending'`, [item.id, item.version_id]);
  const result = await db.query(`update review_photo_replacements set state='pending' where
    item_id=$1 and version_id=$2 and id=$3 and state='staged'`, binding);
  return result.rowCount === 1;
}

export async function approvePhotoReplacement(db: PoolClient, item: ReviewItem) {
  if (!item.pending_replacement_id || item.kind !== "photo" || item.withdrawn_at || item.exclusion !== "none") return false;
  const result = await db.query(`update review_photo_replacements set state='approved',approved_at=clock_timestamp()
    where item_id=$1 and version_id=$2 and id=$3 and state='pending'
    and exists (select 1 from approvals where item_id=$1 and version_id=$2)`,
  [item.id, item.version_id, item.pending_replacement_id]);
  return result.rowCount === 1;
}
