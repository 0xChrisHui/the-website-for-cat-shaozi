import "server-only";

import { z } from "zod";

import { readPublicSample } from "@/features/foundation/samples";
import { displayKey, sampleDisplayKey, sampleEvent, sampleSource } from "./media-key";
import { stage0IntakeSource } from "@/lib/contracts/intake";
import { publishedTimelineItemSchema } from "@/lib/contracts/public";
import { readSiteEnv } from "@/lib/env";
import { evaluateContentPolicy } from "@/lib/policy/content";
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
    replacement_id?: string | null;
    submission_id?: string;
    received_at?: Date | string;
  };

const timelineLimit = 100;
const publicItemSchema = publishedTimelineItemSchema.extend({
  localDate: publishedTimelineItemSchema.shape.localDate.nullable(),
  hasReplacement: z.boolean().optional(),
  // Which submission an item came from. A chapter never mixes items of two submissions.
  submissionId: z.uuid().optional(),
  receivedAt: z.string().optional(),
});
type PublicItem = z.infer<typeof publicItemSchema>;

// 地址带上版本和批准的替换图编号：换图后地址随之变化，边缘缓存不会留住旧图。
function photoMediaRef(row: TimelineRow) {
  return `/api/media/${row.item_id}?v=${row.current_version_id}&r=${row.replacement_id ?? "original"}`;
}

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
      ? photoMediaRef(row) : undefined,
    diaryText: row.kind === "diary" ? row.diary_text ?? undefined : undefined,
    ...(row.has_replacement === undefined ? {} : { hasReplacement: row.has_replacement }),
    ...(row.submission_id === undefined ? {} : { submissionId: row.submission_id }),
    ...(row.received_at === undefined ? {} : { receivedAt: new Date(row.received_at).toISOString() }),
  });
  return result.success ? [result.data] : [];
}

export async function readPublishedView(
  itemId?: string,
  photos = false,
  itemIds?: readonly string[],
  audience?: "story" | "album-only" | { albumDiariesFor: readonly string[] },
) {
  const env = readSiteEnv();
  if (env.ci || !env.environment || !env.DATABASE_URL ||
      !env.SUPABASE_PROJECT_REF || !env.EXPECTED_DATABASE_HOST) return { items: [], sample: false };

  const ticket = await readPublicSample();
  const source = ticket ? sampleSource : stage0IntakeSource;
  const albumDiaries = typeof audience === "object" ? audience.albumDiariesFor : undefined;
  // The diary query is bounded by the submissions from the selected album photos.
  const values: unknown[] = [source, albumDiaries ? null : itemId ? 1 : timelineLimit];
  const eventFilter = ticket ? `and s.event_id = $${values.push(sampleEvent(ticket.runId))}` : "";
  const kindFilter = albumDiaries ? "and i.kind = 'diary'" : photos ? "and i.kind = 'photo'" : "and (not s.album_only or i.kind = 'photo')";
  const audienceFilter = audience === "story" ? "and not s.album_only" : audience ? "and s.album_only" : "";
  const submissionFilter = albumDiaries ? `and s.id = any($${values.push(albumDiaries)}::uuid[])` : "";
  const order = photos ? "a.approved_at desc, i.id desc" : "v.local_date desc nulls last, i.position asc, s.received_at asc, i.id asc";
  const itemFilter = itemId ? `and i.id = $${values.push(itemId)}` : "";

  const collectionFilter = itemIds ? `and i.id = any($${values.push(itemIds)}::uuid[])` : "";

  const replacementProjection = `, exists (
      select 1 from review_photo_replacements p
      where p.item_id = i.id and p.version_id = v.id and p.state = 'approved'
    ) as has_replacement, (
      select p.id from review_photo_replacements p
      where p.item_id = i.id and p.version_id = v.id and p.state = 'approved'
      order by p.approved_at desc, p.id desc limit 1
    ) as replacement_id`;
  const rows = await withWebsiteDb((db) => queryRows<TimelineRow>(db, `
    select i.id as item_id, i.kind, i.position, i.exclusion, i.withdrawn_at,
           s.id as submission_id, s.received_at,
           v.id as current_version_id, to_char(v.local_date, 'YYYY-MM-DD') as local_date,
           case when i.kind = 'diary' then v.diary_text end as diary_text,
           a.version_id as approved_version_id, a.published,
           a.public_view as approval_public_view, r.public_view as rights_public_view,
           d.title, d.caption, d.processed_media_ref${replacementProjection}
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
    where s.source = $1 ${eventFilter} ${itemFilter} ${kindFilter} ${collectionFilter} ${audienceFilter} ${submissionFilter}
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
  return (await readPublishedView(undefined, false, undefined, "story")).items;
}

export async function readAlbumDiaries(submissionIds: readonly string[]): Promise<PublicItem[]> {
  if (!submissionIds.length) return [];
  return (await readPublishedView(undefined, false, undefined, { albumDiariesFor: submissionIds })).items;
}
