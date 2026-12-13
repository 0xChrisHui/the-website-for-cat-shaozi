import type { PoolClient } from "pg";
import { explicitYears } from "@/features/public/diary/parse";
import { extractDiaryMetadata, type Extraction } from "./extract";
import { EXTRACTOR_VERSION } from "./rules";
import type { ReviewItem } from "../review-rows";

/** What to fill on one item version. A null field means "leave it as it is". */
export type FieldFill = Readonly<{
  versionId: string;
  localDate: string | null;
  tags: readonly string[] | null;
  title: string | null;
  /** Kept in the extraction record. Never contains diary text. */
  dateSource: Extraction["dateSource"];
  isLong: boolean;
}>;

type Receipt = Date | string;

const hasText = (item: ReviewItem) => item.kind === "diary" && Boolean(item.diary_text?.trim());
const byPosition = (a: ReviewItem, b: ReviewItem) => a.position - b.position;

function fillFor(item: ReviewItem, source: Extraction, title: string | null): FieldFill | null {
  const localDate = item.local_date === null ? source.localDate : null;
  const tags = item.tags === null && source.tags.length ? source.tags : null;
  const wantedTitle = item.title === null ? title : null;
  if (!localDate && !tags && !wantedTitle) return null;
  return { versionId: item.version_id, localDate, tags, title: wantedTitle, dateSource: source.dateSource, isLong: source.isLong };
}

/**
 * Decides which empty fields to fill, pairing a diary with photos only inside one submission:
 * one diary covers every photo, equal counts pair by position, anything else shares only what is certain.
 * Items that are withdrawn, ambiguous or already approved are never touched.
 */
export function planDiaryMetadata(items: readonly ReviewItem[], receivedAt: Receipt, catNames?: readonly string[]): FieldFill[] {
  const open = items.filter((item) => !item.withdrawn_at && item.exclusion !== "ambiguous" && !item.approval && !item.historical_approval);
  const diaries = open.filter(hasText).sort(byPosition);
  const photos = open.filter((item) => item.kind === "photo").sort(byPosition);
  if (!diaries.length) return [];
  const submissionYears = [...new Set(diaries.flatMap((item) => explicitYears(item.diary_text ?? "")))];
  const extracted = diaries.map((diary) => extractDiaryMetadata({ text: diary.diary_text ?? "", receivedAt, submissionYears, catNames }));
  const fills: FieldFill[] = [];

  diaries.forEach((diary, index) => {
    const source = extracted[index];
    const fill = source && fillFor(diary, source, source.title);
    if (fill) fills.push(fill);
  });

  const photoTitle = (source: Extraction) => (source.isLong ? source.title ?? source.photoName : source.photoName);
  if (diaries.length === 1 && extracted[0]) {
    for (const photo of photos) {
      const fill = fillFor(photo, extracted[0], photoTitle(extracted[0]));
      if (fill) fills.push(fill);
    }
  } else if (diaries.length === photos.length) {
    photos.forEach((photo, index) => {
      const source = extracted[index];
      const fill = source && fillFor(photo, source, photoTitle(source));
      if (fill) fills.push(fill);
    });
  } else {
    // Counts differ: share the date only if every diary agrees, and the first diary's name. No titles.
    const dates = new Set(extracted.map((source) => source.localDate));
    const [shared] = dates.size === 1 ? [...dates] : [];
    const first = extracted[0];
    if (first) {
      const common: Extraction = { ...first, localDate: shared ?? null, isLong: false, title: null };
      for (const photo of photos) {
        const fill = fillFor(photo, common, first.photoName);
        if (fill) fills.push(fill);
      }
    }
  }
  return fills;
}

/** Fills only empty fields and records where they came from. */
export async function writeDiaryMetadata(db: PoolClient, fills: readonly FieldFill[]) {
  for (const fill of fills) {
    const written: string[] = [];
    if (fill.localDate || fill.tags) {
      await db.query(
        "update item_versions set local_date=coalesce(local_date,$2::date), tags=coalesce(tags,$3::jsonb) where id=$1",
        [fill.versionId, fill.localDate, fill.tags ? JSON.stringify(fill.tags) : null],
      );
      if (fill.localDate) written.push("local_date");
      if (fill.tags) written.push("tags");
    }
    if (fill.title) {
      await db.query(`
        insert into item_version_display (version_id,title) values ($1,$2)
        on conflict (version_id) do update set title=excluded.title where item_version_display.title is null
      `, [fill.versionId, fill.title]);
      written.push("title");
    }
    await db.query(`
      insert into item_version_extractions (version_id,extractor_version,result) values ($1,$2,$3::jsonb)
      on conflict (version_id) do nothing
    `, [fill.versionId, EXTRACTOR_VERSION, JSON.stringify({ fields: written, dateSource: fill.dateSource, long: fill.isLong })]);
  }
}

/**
 * Runs inside the approval transaction. A failure here must never block the approval,
 * so everything happens under a savepoint that is rolled back on any error.
 */
export async function applyDiaryMetadata(
  db: PoolClient, items: readonly ReviewItem[], receivedAt: Receipt, catNames?: readonly string[],
): Promise<boolean> {
  let fills: FieldFill[];
  try {
    fills = planDiaryMetadata(items, receivedAt, catNames);
  } catch {
    return false;
  }
  if (!fills.length) return false;
  await db.query("savepoint diary_metadata");
  try {
    await writeDiaryMetadata(db, fills);
    await db.query("release savepoint diary_metadata");
    return true;
  } catch {
    await db.query("rollback to savepoint diary_metadata");
    return false;
  }
}
