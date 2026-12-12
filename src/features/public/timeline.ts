import "server-only";

import { z } from "zod";

import { readPublicSample } from "@/features/foundation/samples";
import { displayKey, sampleDisplayKey, sampleEvent, sampleSource } from "./media-key";
import { stage0IntakeSource } from "@/lib/contracts/intake";
import { publishedTimelineItemSchema } from "@/lib/contracts/public";
import { readSiteEnv } from "@/lib/env";
import { evaluateContentPolicy } from "@/lib/policy/content";
import { readShaoziLaunch } from "@/lib/shaozi-submissions";
import { storyMotion } from "@/lib/contracts/shaozi-story";
import { queryRows, withWebsiteDb, type BusinessRow } from "@/lib/supabase/database";

type TimelineRow = Pick<BusinessRow<"items">, "kind" | "position" | "exclusion" | "withdrawn_at"> &
  Pick<BusinessRow<"approvals">, "item_id" | "published"> &
  Pick<BusinessRow<"item_versions">, "local_date" | "diary_text"> &
  Pick<BusinessRow<"item_version_display">, "title" | "caption" | "processed_media_ref"> & {
    current_version_id: BusinessRow<"item_versions">["id"];
    approved_version_id: BusinessRow<"approvals">["version_id"];
    approval_public_view: BusinessRow<"approvals">["public_view"];
    rights_public_view: BusinessRow<"item_usage_rights">["public_view"];
    has_replacement?: boolean;
    submission_id?: string;
    story_ready?: boolean;
    story_motion?: unknown;
  };

const timelineLimit = 100;
const publicItemSchema = publishedTimelineItemSchema.extend({
  localDate: publishedTimelineItemSchema.shape.localDate.nullable(),
  hasReplacement: z.boolean().optional(),
  submissionId: z.uuid().optional(),
  storyReady: z.boolean().optional(),
  storyMotion: storyMotion.optional(),
});
export type PublicItem = z.infer<typeof publicItemSchema>;

function project(row: TimelineRow, sample: boolean): PublicItem[] {
  const exclusion = row.exclusion === "none" || row.exclusion === "explicit" ? row.exclusion : "ambiguous";
  const { publicView } = evaluateContentPolicy({
    itemId: row.item_id,
    currentVersionId: row.current_version_id,
    approvedVersionId: row.approved_version_id,
    published: row.published === true,
    withdrawn: row.withdrawn_at !== null,
    exclusion,
    usageRights: {
      publicView: row.approval_public_view === true && row.rights_public_view === true,
      privateExport: false,
      arweave: false,
      nft: false,
    },
  });
  if (!publicView || (row.kind === "diary" && !row.diary_text?.trim())) return [];

  const result = publicItemSchema.safeParse({
    itemId: row.item_id,
    currentVersionId: row.current_version_id,
    localDate: row.local_date,
    sortOrder: row.position,
    kind: row.kind,
    title: row.title ?? undefined,
    caption: row.caption ?? undefined,
    publicMediaRef: row.kind === "photo" && row.processed_media_ref ===
      (sample ? sampleDisplayKey : displayKey(row.item_id, row.current_version_id))
      ? "/api/media/" + row.item_id : undefined,
    diaryText: row.kind === "diary" ? row.diary_text ?? undefined : undefined,
    ...(row.has_replacement === undefined ? {} : { hasReplacement: row.has_replacement }),
    ...(row.submission_id === undefined ? {} : { submissionId: row.submission_id }),
    ...(row.story_ready === undefined ? {} : { storyReady: row.story_ready }),
    storyMotion: row.has_replacement ? undefined : storyMotion.safeParse(row.story_motion).data,
  });
  return result.success ? [result.data] : [];
}

export async function readPublishedView(itemId?: string, photos = false, itemIds?: readonly string[]) {
  const env = readSiteEnv();
  if (env.ci || !env.environment || !env.DATABASE_URL ||
      !env.SUPABASE_PROJECT_REF || !env.EXPECTED_DATABASE_HOST) return { items: [], sample: false };

  const ticket = await readPublicSample();
  const source = ticket ? sampleSource : stage0IntakeSource;
  const launch = ticket ? undefined : readShaoziLaunch();
  const values: unknown[] = [source, itemId ? 1 : launch ? null : timelineLimit];
  const eventFilter = ticket ? `and s.event_id = $${values.push(sampleEvent(ticket.runId))}` : "";
  const kindFilter = photos ? "and i.kind = 'photo'" : "";
  const order = photos ? "a.approved_at desc, i.id desc" : "v.local_date desc nulls last, i.position asc, s.received_at asc, i.id asc";
  const itemFilter = itemId ? `and i.id = $${values.push(itemId)}` : "";

  const collectionFilter = itemIds ? `and i.id = any($${values.push(itemIds)}::uuid[])` : "";

  const scopeFilter = launch
    ? `and (s.id=any($${values.push(launch.firstSubmissions)}::uuid[]) or s.received_at>$${values.push(launch.receivedAfter)}::timestamptz)` : "";
  const replacementProjection = itemIds || launch ? `, exists (
      select 1 from review_photo_replacements p
      where p.item_id = i.id and p.version_id = v.id and p.state = 'approved'
    ) as has_replacement` : "";
  const storyProjection = launch
    ? ", s.id as submission_id, coalesce(p.ready,false) as story_ready, p.motion as story_motion" : "";
  const rows = await withWebsiteDb((db) => queryRows<TimelineRow>(db, `
    select i.id as item_id, i.kind, i.position, i.exclusion, i.withdrawn_at,
           v.id as current_version_id, to_char(v.local_date, 'YYYY-MM-DD') as local_date,
           case when i.kind = 'diary' then v.diary_text end as diary_text,
           a.version_id as approved_version_id, a.published,
           a.public_view as approval_public_view, r.public_view as rights_public_view,
           d.title, d.caption, d.processed_media_ref${replacementProjection}${storyProjection}
    from submissions s
    join items i on i.submission_id = s.id
    join lateral (
      select id, local_date, diary_text
      from item_versions
      where item_id = i.id
      order by version desc
      limit 1
    ) v on true
    join approvals a on a.item_id = i.id and a.version_id = v.id
    join item_usage_rights r on r.item_id = i.id
    left join item_version_display d on d.version_id = v.id
    ${launch ? "left join shaozi_story_photos p on p.version_id=v.id" : ""}
    where s.source = $1 ${eventFilter} ${itemFilter} ${kindFilter} ${collectionFilter} ${scopeFilter}
      and (i.kind = 'diary' or d.processed_media_ref = case
        when s.source = 'memorial-review-sample' then 'memorial-sample/approved-photo'
        else 'memorial/display/' || i.id || '/' || v.id end)
      and i.withdrawn_at is null and i.exclusion = 'none'
      and (i.kind <> 'diary' or nullif(btrim(v.diary_text), '') is not null)
      and a.published and a.public_view and r.public_view
    order by ${order}
    limit $2
  `, values));
  return { items: rows.flatMap((row) => project(row, Boolean(ticket))), sample: Boolean(ticket) };
}

export async function readPublishedTimeline(): Promise<PublicItem[]> {
  return (await readPublishedView()).items;
}
