import type { PoolClient } from "pg";
import { withExportMutation } from "@/features/foundation/private-export";
import type { reviewDisplayBlob } from "@/features/intake/review-display";
import { displayKey } from "@/features/public/media-key";
import { stage0IntakeSource } from "@/lib/contracts/intake";
import { readAutoApproval } from "./auto-settings";
import { inboxPlan } from "./inbox-policy";
import { writeInboxApproval } from "./inbox-write";
import { readRealPreparation } from "./mail-preparation";
import { readReviewItems } from "./review-rows";

type Transaction = <T>(run: (db: PoolClient) => Promise<T>) => Promise<T>;
type Options = { root: string; blob: ReturnType<typeof reviewDisplayBlob>; signal: AbortSignal };
type Submission = { id: string; received_at: Date };
type Setting = NonNullable<Awaited<ReturnType<typeof readAutoApproval>>>;
const batch = 10;

async function untouchedSubmissions(db: PoolClient, setting: Setting, cursor: string | null, exact: string | null) {
  const result = await db.query<Submission>(`
    select s.id,s.received_at from submissions s
    join lateral (
      select status,created_at from jobs where kind='foundation.intake' and schema_version=1
        and sample_run_id is null and payload->>'submissionId'=s.id::text order by created_at,id limit 1
    ) intake on intake.status='done' and intake.created_at>$3::timestamptz
    where s.source=$1 and s.sender_hash=$2 and s.received_at>$3::timestamptz
      and ($4::uuid is null or s.id>$4) and ($5::uuid is null or s.id=$5)
      and exists (select 1 from items where submission_id=s.id)
      and not exists (
        select 1 from items i join item_versions v on v.item_id=i.id
        left join approvals a on a.item_id=i.id
        left join item_version_display d on d.version_id=v.id
        left join item_usage_rights r on r.item_id=i.id
        where i.submission_id=s.id and (v.version<>1 or i.exclusion='ambiguous' or
          a.item_id is not null or d.version_id is not null or r.item_id is not null)
      )
    order by s.id limit $6
  `, [stage0IntakeSource, setting.sender, setting.confirmedAt, cursor, exact, batch]);
  return result.rows;
}

async function plansFor(db: PoolClient, submission: Submission) {
  const setup = await readRealPreparation(db, submission.id, submission.received_at);
  const items = await readReviewItems(db, submission.id, false, "worker");
  if (!setup.found || setup.status !== "done" || setup.missingPhotos(items)) return [];
  const plans = [];
  for (const item of items) {
    const plan = inboxPlan(item, setup.metadata(item.position));
    if (!plan || item.approval || item.historical_approval || item.version_number !== 1) return [];
    const requiresPhoto = item.kind === "photo" && item.exclusion === "none" && (plan.publicView || plan.privateExport);
    if (requiresPhoto && !setup.displayReady(item)) return [];
    plans.push({ item, plan, requiresPhoto });
  }
  return plans;
}

export function createAutoApprover(transaction: Transaction, { blob, signal }: Options) {
  let cursor: string | null = null;
  let lastSetting: number | undefined;
  async function poll(db: PoolClient) {
    const setting = await readAutoApproval(db);
    if (lastSetting !== setting?.version) cursor = null;
    lastSetting = setting?.version;
    if (!setting || signal.aborted) return;
    const submissions = await untouchedSubmissions(db, setting, cursor, null);
    for (const submission of submissions) {
      if (signal.aborted) return;
      cursor = submission.id;
      try {
        const candidates = await plansFor(db, submission);
        if (!candidates.length) continue;
        const verifiedPhotos = new Set<string>();
        for (const { item, requiresPhoto } of candidates) {
          if (requiresPhoto && await blob.read(displayKey(item.id, item.version_id), signal)) verifiedPhotos.add(item.version_id);
        }
        if (candidates.some(({ item, requiresPhoto }) => requiresPhoto && !verifiedPhotos.has(item.version_id))) continue;
        await transaction((client) => withExportMutation(client, null, async () => {
          const current = await readAutoApproval(client);
          if (current?.version !== setting.version || current.sender !== setting.sender ||
              !(await untouchedSubmissions(client, current, null, submission.id)).length) return { value: undefined, exportChanged: false };
          // The settings toggle, submission edits and approvals all hold this scope lock.
          const plans = await plansFor(client, submission);
          if (plans.some(({ item, requiresPhoto }) => requiresPhoto && !verifiedPhotos.has(item.version_id))) {
            return { value: undefined, exportChanged: false };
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
