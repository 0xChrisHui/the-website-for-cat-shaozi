import {
  countGraphemes,
  explicitYears,
  formatLocalDate,
  isCalendarDate,
  parseDiary,
  receivedYear,
} from "@/features/public/diary/parse";
import { CAT_NAMES } from "@/features/public/site-identity";
import { extractKeywords, photoNameFrom, titleFrom } from "./keywords";
import { LONG_DIARY_MIN_GRAPHEMES } from "./rules";

export type ExtractionInput = Readonly<{
  /** The raw diary text. */
  text: string;
  /** When the submission arrived. Its year (Asia/Shanghai) fills a date written without a year. */
  receivedAt: Date | string;
  catNames?: readonly string[];
  /** Years written explicitly elsewhere in the same submission. Used only if exactly one distinct year. */
  submissionYears?: readonly number[];
}>;

export type DateSource = "prefix" | "submission" | "received";

export type Extraction = Readonly<{
  /** YYYY-MM-DD, or null when no real calendar date could be built. */
  localDate: string | null;
  dateSource: DateSource | null;
  /** Long diaries get a title. Short ones do not. */
  isLong: boolean;
  graphemes: number;
  /** The text shown to readers: no cat-name line, no date prefix. */
  body: string;
  tags: readonly string[];
  /** Always generated when there is a keyword, whatever the diary length. */
  photoName: string | null;
  /** Only for long diaries. Applied to the diary and its photo alike. */
  title: string | null;
}>;

function resolveYear(
  prefixYear: number | null,
  submissionYears: readonly number[],
  text: string,
  receivedAt: Date | string,
): { year: number; source: DateSource } | null {
  if (prefixYear !== null) return { year: prefixYear, source: "prefix" };
  const years = new Set([...submissionYears, ...explicitYears(text)]);
  const [only] = years.size === 1 ? [...years] : [];
  if (only !== undefined) return { year: only, source: "submission" };
  const received = receivedYear(receivedAt);
  return received === null ? null : { year: received, source: "received" };
}

/** Pure and deterministic. Missing information stays null; nothing here throws on odd text. */
export function extractDiaryMetadata(input: ExtractionInput): Extraction {
  const catNames = input.catNames ?? CAT_NAMES;
  const parsed = parseDiary(input.text, catNames);
  const graphemes = countGraphemes(parsed.body);
  const isLong = graphemes >= LONG_DIARY_MIN_GRAPHEMES;

  let localDate: string | null = null;
  let dateSource: DateSource | null = null;
  if (parsed.date) {
    const { month, day } = parsed.date;
    const resolved = resolveYear(parsed.date.year, input.submissionYears ?? [], input.text, input.receivedAt);
    if (resolved && isCalendarDate(resolved.year, month, day)) {
      localDate = formatLocalDate(resolved.year, month, day);
      dateSource = resolved.source;
    }
  }

  const keywords = extractKeywords(parsed.body, catNames);
  const photoName = photoNameFrom(parsed.body, keywords);
  return {
    localDate,
    dateSource,
    isLong,
    graphemes,
    body: parsed.body,
    tags: keywords.map(({ word }) => word),
    photoName,
    title: isLong ? titleFrom(parsed.body, catNames, photoName) : null,
  };
}
