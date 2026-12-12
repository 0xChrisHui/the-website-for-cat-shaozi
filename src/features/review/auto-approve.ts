import type { PoolClient } from "pg";
import { lockExportScope, withExportMutation } from "@/features/foundation/private-export";
import { prepareReviewDisplay, type reviewDisplayBlob } from "@/features/intake/review-display";
import { displayKey } from "@/features/public/media-key";
import { stage0IntakeSource } from "@/lib/contracts/intake";
import type { ShaoziLaunch } from "@/lib/shaozi-submissions";
import { readAutoApproval } from "./auto-settings";
import { inboxPlan } from "./inbox-policy";
import { writeInboxApproval } from "./inbox-write";
import { readRealPreparation } from "./mail-preparation";
import { readReviewItems } from "./review-rows";
import { writeShaoziMetadata } from "./shaozi-metadata";

type Transaction = <T>(run: (db: PoolClient) => Promise<T>) => Promise<T>;
type Options = { root: string; blob: ReturnType<typeof reviewDisplayBlob>; signal: AbortSignal; launch?: ShaoziLaunch };
type Submission = { id: string; received_at: Date };
type Setting = NonNullable<Awaited<ReturnType<typeof readAutoApproval>>>;
const batch = 10;

async function pendingSubmissions(db: PoolClient, setting: Setting, cursor: string | null, exact: string | null, launch?: ShaoziLaunch) {
  const cutoff = setting.mode === "new-submissions-v1" ? setting.confirmedAt : null;
  const result = await db.query<Submission>(`
    select s.id,s.received_at from submissions s
    join lateral (
      select status,created_at from jobs where kind='foundation.intake' and schema_version=1
        and sample_run_id is null and payload->>'submissionId'=s.id::text order by created_at,id limit 1
    ) intake on intake.status='done'
    where s.source=$1 and s.sender_hash=$2
      and ($3::timestamptz is null or (s.received_at>$3::timestamptz and intake.created_at>$3::timestamptz))
      and ($4::uuid is null or s.id>$4) and ($5::uuid is null or s.id=$5)
      ${launch ? "and (s.id=any($7::uuid[]) or s.received_at>$8::timestamptz)" : ""}
      and exists (
        select 1 from items i
        join lateral (select id,version from item_versions where item_id=i.id order by version desc limit 1) v on true
        where i.submission_id=s.id and i.withdrawn_at is null and i.exclusion<>'ambiguous'
          and ($3::timestamptz is null or v.version=1)
          and not exists (select 1 from approvals a where a.item_id=i.id)
      )
      and ($3::timestamptz is null or not exists (
        select 1 from items i join item_versions v on v.item_id=i.id
        left join approvals a on a.item_id=i.id
        left join item_version_display d on d.version_id=v.id
        left join item_usage_rights r on r.item_id=i.id
        where i.submission_id=s.id and (v.version<>1 or i.exclusion='ambiguous' or
          a.item_id is not null or d.version_id is not null or r.item_id is not null)
      ))
    order by s.id limit $6
  `, [stage0IntakeSource, setting.sender, cutoff, cursor, exact, batch,
    ...(launch ? [launch.firstSubmissions, launch.receivedAfter] : [])]);
  return result.rows;
}

async function plansFor(db: PoolClient, submission: Submission, historical: boolean) {
  const setup = await readRealPreparation(db, submission.id, submission.received_at);
  const items = await readReviewItems(db, submission.id, false, historical ? "history-worker" : "worker");
  if (!setup.found || setup.status !== "done" || setup.missingPhotos(items)) return [];
  const plans = [];
  for (const item of items) {
    const plan = inboxPlan(item, setup.metadata(item.position));
    if (!plan || item.approval || item.historical_approval || item.replacement_waiting ||
        (!historical && item.version_number !== 1)) {
      if (historical) continue;
      return [];
    }
    const requiresPhoto = item.kind === "photo" && item.exclusion === "none" && (plan.publicView || plan.privateExport);
    const displayReady = setup.displayReady(item);
    if (requiresPhoto && !displayReady) {
      if (!historical) return [];
      const displayStatus = setup.job(item.id, item.version_id)?.status;
      if (displayStatus && displayStatus !== "done") continue;
    }
    plans.push({ item, plan, requiresPhoto, displayReady });
  }
  return plans;
}

export function createAutoApprover(transaction: Transaction, { root, blob, signal, launch }: Options) {
  let cursor: string | null = null;
  let lastSetting: number | undefined;
  let backfillDone = false;
  async function poll(db: PoolClient) {
    const setting = await readAutoApproval(db);
    if (lastSetting !== setting?.version) cursor = null;
    lastSetting = setting?.version;
    if (!setting || signal.aborted) return;
    if (launch && !backfillDone) {
      await transaction(async (client) => {
        await lockExportScope(client, null);
        const current = await readAutoApproval(client);
        if (current?.version !== setting.version) return;
        const { rows } = await client.query<Submission>(`
          select id, received_at from submissions
          where id=any($1::uuid[]) and source=$2 and sender_hash=$3
        `, [launch.firstSubmissions, stage0IntakeSource, setting.sender]);
        for (const submission of rows) {
          const setup = await readRealPreparation(client, submission.id, submission.received_at);
          const items = await readReviewItems(client, submission.id, false, "history-worker");
          await writeShaoziMetadata(client, items.filter((item) =>
            item.approval?.published && item.approval.public_view && item.rights?.public_view &&
            !item.withdrawn_at && item.exclusion === "none"), (position) => setup.metadata(position).date);
        }
      });
      backfillDone = true;
    }
    const historical = setting.mode === "pending-history-v1";
    const submissions = await pendingSubmissions(db, setting, cursor, null, launch);
    for (const submission of submissions) {
      if (signal.aborted) return;
      cursor = submission.id;
      try {
        const candidates = await plansFor(db, submission, historical);
        if (!candidates.length) continue;
        const verifiedPhotos = new Set<string>();
        for (const { item, requiresPhoto, displayReady } of candidates) {
          if (!requiresPhoto) continue;
          const key = displayKey(item.id, item.version_id);
          try {
            if (displayReady && await blob.read(key, signal)) {
              verifiedPhotos.add(item.version_id);
            } else if (historical) {
              await prepareReviewDisplay(db, { itemId: item.id, versionId: item.version_id }, root, blob, signal);
              if (await blob.read(key, signal)) verifiedPhotos.add(item.version_id);
            }
          } catch {
            signal.throwIfAborted();
          }
        }
        const verified = ({ item, requiresPhoto }: typeof candidates[number]) => !requiresPhoto || verifiedPhotos.has(item.version_id);
        if (!candidates.some(verified) || (!historical && !candidates.every(verified))) continue;
        await transaction((client) => withExportMutation(client, null, async () => {
          const current = await readAutoApproval(client);
          if (current?.version !== setting.version || current.sender !== setting.sender ||
              !(await pendingSubmissions(client, current, null, submission.id, launch)).length) return { value: undefined, exportChanged: false };
          // The settings toggle, submission edits and approvals all hold this scope lock.
          const currentPlans = await plansFor(client, submission, historical);
          if (!historical && !currentPlans.every(verified)) return { value: undefined, exportChanged: false };
          const plans = currentPlans.filter(verified);
          if (launch) {
            const setup = await readRealPreparation(client, submission.id, submission.received_at);
            await writeShaoziMetadata(client, plans.filter(({ plan }) => plan.publicView).map(({ item }) => item),
              (position) => setup.metadata(position).date);
          }
          for (const { item, plan } of plans) {
            signal.throwIfAborted();
            await writeInboxApproval(client, item, plan, false, "automatic");
          }
          return { value: undefined, exportChanged: plans.some(({ plan }) => plan.privateExport) };
        }));
      } catch {
        if (!signal.aborted) console.warn("自动审批待重试");
      }
    }
    if (submissions.length < batch) cursor = null;
  }
  return async (db: PoolClient) => {
    try {
      if (!signal.aborted) await poll(db);
    } catch {
      // This optional poll shares the intake worker. Its next tick retries the scan.
      if (!signal.aborted) console.warn("自动审批巡检稍后重试");
    }
  };
}
