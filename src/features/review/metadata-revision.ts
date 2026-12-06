import type { PoolClient } from "pg";
import type { ReviewItem, ReviewMetadata } from "./review-rows";

export async function saveMetadataRevision(db: PoolClient, item: ReviewItem, metadata: ReviewMetadata) {
  const { local_date, title, caption, diary_text, tags } = item;
  // Each save gets a fresh binding, including when an edit restores the same text.
  await db.query(`
    insert into review_metadata_revisions (item_id,version_id,previous_metadata,metadata)
    values ($1,$2,$3,$4)
    on conflict (item_id,version_id) where approved_at is null
    do update set metadata=excluded.metadata, id=excluded.id
  `, [item.id, item.version_id, { local_date, title, caption, diary_text, tags }, metadata]);
}

export async function approveMetadataRevision(db: PoolClient, item: ReviewItem, revision: NonNullable<ReviewItem["pending_revision"]>) {
  const result = await db.query(`
    update review_metadata_revisions set approved_at=clock_timestamp()
    where id=$1 and version_id=$2 and approved_at is null
  `, [revision.id, item.version_id]);
  if (result.rowCount !== 1) return false;

  // Keep the exact approved media and original permanent-operation binding.
  // Existing export consumers accept an empty string for an approved diary, and require a string.
  const body = item.kind === "diary" && item.approval?.private_export ? revision.diary_text ?? "" : revision.diary_text;
  await db.query("update item_versions set local_date=$2, diary_text=$3, tags=$4::jsonb where id=$1",
    [item.version_id, revision.local_date, body, revision.tags ? JSON.stringify(revision.tags) : null]);
  await db.query(`
    insert into item_version_display (version_id,title,caption) values ($1,$2,$3)
    on conflict (version_id) do update set title=excluded.title, caption=excluded.caption
  `, [item.version_id, revision.title, revision.caption]);
  return true;
}
