import type { PoolClient } from "pg";
import { normalizeIntakeDate } from "@/features/intake/normalize";
import type { ReviewItem } from "./review-rows";

const shortDiaryLimit = 40;
const datedLine = /^(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日[\s：:]*/u;
const isoLine = /^(\d{4})-(\d{2})-(\d{2})(?=$|[\s：:])[\s：:]*/u;
const recordedYear = /(?:^|\D)(\d{4})\s*年/u;

export function diaryMetadata(text: string, knownDate: string | null = null) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines[0] === "勺子") lines.shift();
  const yearHint = knownDate?.slice(0, 4) ?? recordedYear.exec(text)?.[1];
  const dates = new Set<string>();
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const match = datedLine.exec(line) ?? isoLine.exec(line);
    if (!match) continue;
    const [prefix, year, month, day] = match;
    if (year || yearHint) {
      const hint = [year ?? yearHint, month?.padStart(2, "0"), day?.padStart(2, "0")].join("-");
      const parsed = normalizeIntakeDate({ dateHint: hint, receivedAt: "2000-01-01T00:00:00Z" });
      if (parsed.status === "resolved") dates.add(parsed.localDate);
    }
    lines[index] = line.slice(prefix.length);
  }
  const body = lines.join(" ").trim();
  const lead = body.split(/[。！？!?；;\n]/u)[0]?.split(/[，,]/u)[0]?.trim() ?? "";
  const action = lead.replace(/^勺子\s*/u, "").replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "").trim();
  const title = action.match(/^在(.+?)找到(?:了)?(.+)$/u)
    ? action.replace(/^在(.+?)找到(?:了)?(.+)$/u, "$1的$2") : action;
  const photoTitle = Array.from(title).slice(0, 24).join("").trim() || null;
  return {
    date: knownDate ?? (dates.size === 1 ? [...dates][0] ?? null : null),
    photoTitle,
    diaryTitle: Array.from(body.replace(/\s/gu, "")).length >= shortDiaryLimit ? photoTitle : null,
  };
}

export async function writeShaoziMetadata(
  db: PoolClient,
  items: ReviewItem[],
  dateHint: (position: number) => string | null,
) {
  const diaries = items.filter((item) => item.kind === "diary" && item.diary_text?.trim());
  const metadata = new Map(diaries.map((item) => [
    item.id,
    diaryMetadata(item.diary_text ?? "", item.local_date ?? dateHint(item.position)),
  ]));
  const [diary] = diaries;
  const common = diary && diaries.length === 1 ? metadata.get(diary.id) : undefined;
  for (const item of items) {
    const resolved = item.kind === "diary" ? metadata.get(item.id) : common;
    const date = dateHint(item.position) ?? resolved?.date;
    const title = item.kind === "photo" ? resolved?.photoTitle : resolved?.diaryTitle;
    if (date && !item.local_date) {
      await db.query("update item_versions set local_date=$2 where id=$1 and local_date is null", [item.version_id, date]);
    }
    if (title && !item.title) {
      await db.query(`
        insert into item_version_display (version_id,title) values ($1,$2)
        on conflict (version_id) do update set title=excluded.title
        where item_version_display.title is null
      `, [item.version_id, title]);
    }
  }
}
