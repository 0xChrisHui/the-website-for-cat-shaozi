import "server-only";

import { readPublicSample, readSample } from "@/features/foundation/samples";
import { stage0IntakeSource } from "@/lib/contracts/intake";
import { readSiteEnv } from "@/lib/env";
import { queryRows, type BusinessRow } from "@/lib/supabase/database";
import { requireMaintainer } from "@/lib/supabase/server";
import type { PoolClient } from "pg";

import { sampleEvent, sampleSource } from "@/features/public/media-key";

const sampleSender = "1".repeat(64);

export async function reviewScope() {
  const sample = await readSample();
  if (!sample && (await readPublicSample() || !(await requireMaintainer()))) return null;
  const env = readSiteEnv();
  return {
    sample,
    source: sample ? sampleSource : stage0IntakeSource,
    event: sample ? sampleEvent(sample.runId) : null,
    sender: sample ? sampleSender : env.GROK_SENDER_SHA256,
    ready: Boolean(!env.ci && env.environment && env.DATABASE_URL && env.SUPABASE_PROJECT_REF && env.EXPECTED_DATABASE_HOST),
  };
}

export type ReviewScope = NonNullable<Awaited<ReturnType<typeof reviewScope>>>;

const scopeFilter = "source = $1 and ($2::text is null or event_id = $2)";

export const inboxPageSize = 25;
export const inboxStates = ["all", "pending", "approved"] as const;
export type InboxState = (typeof inboxStates)[number];

export function readInboxSubmissions(db: PoolClient, scope: ReviewScope, state: InboxState, page: number, entry?: string) {
  return queryRows<{ id: string; received_at: Date; state: Exclude<InboxState, "all"> | "withdrawn"; original_text: string | null }>(db, `
    with inbox as (
      select s.id, s.received_at, to_jsonb(s)->>'original_text' as original_text, case
        when summary.item_count > 0 and summary.live_count = 0 then 'withdrawn'
        when intake.status in ('queued', 'running', 'needs_attention') or summary.pending then 'pending'
        when summary.live_count > 0 then 'approved'
        else 'pending'
      end as state
      from submissions s
      left join lateral (
        select status from jobs where kind='foundation.intake' and schema_version=1 and sample_run_id is null
          and payload->>'submissionId'=s.id::text order by created_at desc, id desc limit 1
      ) intake on $1 <> 'memorial-review-sample'
      cross join lateral (
        select count(*) as item_count, count(*) filter (where i.withdrawn_at is null) as live_count,
          bool_or(i.withdrawn_at is null and (a.item_id is null or rev.id is not null or photo.id is not null)) as pending
        from items i
        left join lateral (select id from item_versions where item_id=i.id order by version desc limit 1) v on true
        left join approvals a on a.item_id=i.id and a.version_id=v.id
        left join review_metadata_revisions rev on rev.item_id=i.id and rev.version_id=v.id and rev.approved_at is null
        left join review_photo_replacements photo on photo.item_id=i.id and photo.version_id=v.id and photo.state='pending'
        where i.submission_id=s.id
      ) summary
      where s.source=$1 and ($2::text is null or s.event_id=$2)
        and (intake.status is not null or summary.item_count > 0)
    )
    select id, received_at, state, original_text from inbox
    where ($6::uuid is null and ($3='all' or state=$3)) or id=$6
    order by received_at desc, id desc limit $4 offset $5
  `, [scope.source, scope.event, state, inboxPageSize + 1, entry ? 0 : (page - 1) * inboxPageSize, entry ?? null]);
}

export async function findSubmission(db: PoolClient, scope: ReviewScope, id: string, lock = false) {
  const [row] = await queryRows<Pick<BusinessRow<"submissions">, "received_at" | "sender_hash">>(db, `
    select received_at, sender_hash from submissions where ${scopeFilter} and id = $3
    ${lock ? "for update" : ""}
  `, [scope.source, scope.event, id]);
  return row;
}

export { canPublish, readReviewItems, type ReviewItem } from "./review-rows";
