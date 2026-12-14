import type { PoolClient } from "pg";
import { z } from "zod";
import { readMotionConfig } from "@/features/public/story/motion-config";
import { stage0IntakeSource } from "@/lib/contracts/intake";
import type { HistoryEntry, MotionRow, Patch, Result, Stage, Store } from "./pipeline";
import { planSchema } from "./schemas";

export const LEASE_MINUTES = 15;

type DbRow = {
  version_id: string; item_id: string; stage: Stage; candidate: number; evidence_rounds: number; attempts: number;
  plan: unknown; config: unknown; history: unknown; evidence: unknown; lease: string;
};
/** A missing value is SQL null. The JSON text "null" would be stored as a JSON value and break the column checks. */
const json = (value: unknown): string | null => (value === null || value === undefined ? null : JSON.stringify(value));
const historySchema = z.array(z.object({ candidate: z.number(), effect: z.string().nullable(), idea: z.string().nullable(), reason: z.string() })).catch([]);
const COLUMNS = `version_id, item_id, stage, candidate, evidence_rounds, attempts, plan, config, history, evidence, lease_until::text as lease`;

function toRow(row: DbRow): MotionRow {
  const plan = planSchema.safeParse(row.plan);
  return {
    versionId: row.version_id, itemId: row.item_id, stage: row.stage, candidate: row.candidate,
    evidenceRounds: row.evidence_rounds, attempts: row.attempts,
    plan: plan.success ? plan.data : null,
    config: readMotionConfig(row.config),
    history: historySchema.parse(row.history ?? []) as HistoryEntry[],
    evidence: row.evidence ?? null,
  };
}

/** The same test the site applies: the newest version, approved, public, not withdrawn, and not replaced by another picture. */
const CURRENT_PUBLIC_PHOTO = `
  select 1 from items i
  join submissions s on s.id = i.submission_id and not s.album_only
  join item_versions v on v.item_id = i.id
  join approvals a on a.item_id = i.id and a.version_id = v.id
  join item_usage_rights r on r.item_id = i.id
  where v.id = $1 and i.kind = 'photo' and i.withdrawn_at is null and i.exclusion = 'none'
    and v.version = (select max(version) from item_versions where item_id = i.id)
    and a.published and a.public_view and r.public_view
    and not exists (select 1 from review_photo_replacements p where p.version_id = v.id and p.state in ('approved','pending','staged'))
`;

/** Queues every public photo that has no row yet. A photo with a replacement picture is left out: the effect was made for the original. */
export async function discover(db: PoolClient, promptVersion: string): Promise<number> {
  const result = await db.query(`
    insert into story_motion (version_id, item_id, prompt_version)
    select v.id, i.id, $1
    from items i
    join submissions s on s.id = i.submission_id and s.source = $2 and not s.album_only
    join lateral (select id from item_versions where item_id = i.id order by version desc limit 1) v on true
    join approvals a on a.item_id = i.id and a.version_id = v.id and a.published and a.public_view
    join item_usage_rights r on r.item_id = i.id and r.public_view
    join item_version_display d on d.version_id = v.id
    where i.kind = 'photo' and i.withdrawn_at is null and i.exclusion = 'none'
      and d.processed_media_ref = 'memorial/display/' || i.id || '/' || v.id
      and not exists (select 1 from review_photo_replacements p where p.version_id = v.id and p.state in ('approved','pending','staged'))
    on conflict (version_id) do nothing
  `, [promptVersion, stage0IntakeSource]);
  return result.rowCount ?? 0;
}

/** Takes one due row and leases it. Two workers can never hold the same row. */
export async function claimOne(db: PoolClient): Promise<{ row: MotionRow; lease: string } | null> {
  const { rows } = await db.query<DbRow>(`
    update story_motion
    set lease_until = now() + interval '${LEASE_MINUTES} minutes', updated_at = now(),
        stage = case when stage = 'queued' then 'planning' else stage end
    where version_id = (
      select version_id from story_motion
      where stage in ('queued','planning','rehearsing','reviewing') and next_attempt_at <= now()
        and (lease_until is null or lease_until < now())
      order by next_attempt_at, version_id limit 1 for update skip locked
    )
    returning ${COLUMNS}
  `);
  const [row] = rows;
  return row ? { row: toRow(row), lease: row.lease } : null;
}

/** A store for one claimed row. It remembers the lease and refuses every write once it is no longer ours. */
export function rowStore(db: PoolClient, initialLease: string): Store {
  let lease = initialLease;
  return {
    async save(row, patch: Patch) {
      const next: MotionRow = { ...row };
      const fields: Record<string, unknown> = { ...patch };
      delete fields.nextAttemptAt;
      delete fields.errorCode;
      Object.assign(next, fields);
      const { rows } = await db.query<DbRow>(`
        update story_motion
        set stage = $3, candidate = $4, evidence_rounds = $5, attempts = $6, plan = $7::jsonb, config = $8::jsonb,
            history = $9::jsonb, evidence = $10::jsonb, error_code = $12,
            next_attempt_at = coalesce($11::timestamptz, next_attempt_at),
            lease_until = case when $11::timestamptz is null then now() + interval '${LEASE_MINUTES} minutes' else null end,
            updated_at = now()
        where version_id = $1 and lease_until = $2::timestamptz
        returning ${COLUMNS}
      `, [
        row.versionId, lease, next.stage, next.candidate, next.evidenceRounds, next.attempts,
        json(next.plan), json(next.config), json(next.history ?? []), json(next.evidence),
        patch.nextAttemptAt ? patch.nextAttemptAt.toISOString() : null, patch.errorCode ?? null,
      ]);
      const [saved] = rows;
      if (!saved) return null;
      lease = saved.lease;
      return next;
    },

    async publish(row, result: Result) {
      await db.query("begin");
      try {
        const current = await db.query(CURRENT_PUBLIC_PHOTO, [row.versionId]);
        if (!current.rowCount) {
          const done = await db.query(
            "update story_motion set stage = 'superseded', lease_until = null, updated_at = now() where version_id = $1 and lease_until = $2::timestamptz",
            [row.versionId, lease],
          );
          await db.query("commit");
          return done.rowCount ? "superseded" : "lost";
        }
        const done = await db.query(`
          update story_motion
          set stage = 'published', outcome = $3, outcome_reason = $4, config = $5::jsonb, history = $6::jsonb,
              plan = null, evidence = null, error_code = null, published_at = now(), lease_until = null, updated_at = now()
          where version_id = $1 and lease_until = $2::timestamptz
        `, [row.versionId, lease, result.outcome, result.reason, json(result.outcome === "motion" ? result.config : null), json(row.history)]);
        await db.query(done.rowCount ? "commit" : "rollback");
        return done.rowCount ? "published" : "lost";
      } catch (error) {
        await db.query("rollback").catch(() => undefined);
        throw error;
      }
    },
  };
}
