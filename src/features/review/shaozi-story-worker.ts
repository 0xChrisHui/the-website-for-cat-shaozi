import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { reviewDisplayBlob } from "@/features/intake/review-display";
import { displayKey } from "@/features/public/media-key";
import { stage0IntakeSource } from "@/lib/contracts/intake";
import { storyEffectKey } from "@/lib/contracts/shaozi-story";
import type { ShaoziLaunch } from "@/lib/shaozi-submissions";
import { processShaoziPhoto } from "./shaozi-motion";

export async function processNextShaoziPhoto(
  db: PoolClient,
  launch: ShaoziLaunch,
  blob: ReturnType<typeof reviewDisplayBlob>,
  model: string,
  signal: AbortSignal,
) {
  const { rows: [entry] } = await db.query<{ item_id: string; version_id: string }>(`
    select i.id as item_id, v.id as version_id
    from submissions s join items i on i.submission_id=s.id
    join lateral (select id from item_versions where item_id=i.id order by version desc limit 1) v on true
    join approvals a on a.item_id=i.id and a.version_id=v.id
    join item_usage_rights r on r.item_id=i.id
    left join shaozi_story_photos p on p.version_id=v.id
    where s.source=$1 and (s.id=any($2::uuid[]) or s.received_at>$3::timestamptz)
      and i.kind='photo' and i.exclusion='none' and i.withdrawn_at is null
      and a.published and a.public_view and r.public_view
      and a.approved_at < now()-interval '5 seconds'
      and (p.version_id is null or (not p.ready and p.attempts<3 and p.next_attempt_at<=now()))
    order by coalesce(p.next_attempt_at, a.approved_at), i.id limit 1
  `, [stage0IntakeSource, launch.firstSubmissions, launch.receivedAfter]);
  if (!entry) return;
  let motion = null;
  try {
    const bytes = await blob.read(displayKey(entry.item_id, entry.version_id), signal);
    if (!bytes) throw new Error("Story 展示图缺失");
    const selected = await processShaoziPhoto(bytes, model, signal);
    if (selected) {
      const digest = createHash("sha256").update(selected.overlay).digest("hex").slice(0, 32);
      const key = storyEffectKey(entry.version_id, digest);
      if (!await blob.read(key, signal)) await blob.write(key, selected.overlay, signal);
      motion = { ...selected.area, digest };
    }
  } catch {
    if (signal.aborted) return;
    await db.query(`
      insert into shaozi_story_photos (version_id, attempts, next_attempt_at, reason)
      values ($1,1,now()+interval '1 minute','Story 制作失败')
      on conflict (version_id) do update set attempts=shaozi_story_photos.attempts+1,
        next_attempt_at=now()+interval '5 minutes', reason=excluded.reason
      where not shaozi_story_photos.ready and shaozi_story_photos.attempts<3
    `, [entry.version_id]);
    return;
  }
  signal.throwIfAborted();
  await db.query(`
    insert into shaozi_story_photos (version_id, ready, motion) values ($1,true,$2)
    on conflict (version_id) do update set ready=true, motion=excluded.motion, reason=null
  `, [entry.version_id, motion]);
}
