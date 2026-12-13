/**
 * Pure diary text parsing shared by extraction (review) and display (public).
 * It never throws and never invents data: whatever it cannot read stays null.
 */
export const DIARY_TIME_ZONE = "Asia/Shanghai";

export type DiaryDate = Readonly<{ year: number | null; month: number; day: number }>;

export type ParsedDiary = Readonly<{
  /** The cat-name line removed from the top, if there was one. */
  catLine: string | null;
  /** The date prefix removed from the top of the text, if it was a real calendar date. */
  date: DiaryDate | null;
  /** The text without the cat-name line and the date prefix. */
  body: string;
}>;

const DIGITS = "零一二三四五六七八九";
const NUM = "([0-9]+|[〇零一二三四五六七八九十]+)";
const TAIL = "(?:\\s*[（(]?(?:周|星期)[一二三四五六日天][）)]?)?[\\s:：,，、\\-—]*";
const FULL_CN = new RegExp(`^(?:${NUM}\\s*年\\s*)?${NUM}\\s*月\\s*${NUM}\\s*[日号]${TAIL}`, "u");
const ISO = new RegExp(`^([0-9]{4})\\s*[-/.]\\s*([0-9]{1,2})\\s*[-/.]\\s*([0-9]{1,2})(?![0-9])${TAIL}`, "u");
const SHORT = new RegExp(`^([0-9]{1,2})\\s*[/.]\\s*([0-9]{1,2})(?![0-9])(?=[\\s:：,，、\\-—]|$)${TAIL}`, "u");
const NOISE = /[\p{P}\p{S}\p{Z}\p{Cf}\s]/gu;
const REPLY_PREFIX = /^\s*(?:re|fwd?|回复|答复|转发)\s*[:：]\s*/iu;
const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/u;
/** Where a quoted reply, a forwarded message or a signature block begins. Everything from here on is not the diary. */
const QUOTE_START = /^\s*(?:>|on\b.+\bwrote\s*[:：]?\s*$|(?:发件人|寄件者|from|sent|to|subject)\s*[:：]|-{2,}\s*(?:original message|原始邮件)|_{5,}\s*$)/iu;

export function normalizeDiaryText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0));
}

/** Reads "12", "十二", "二〇二六" and "二十五". Returns null for anything else. */
export function chineseNumber(raw: string): number | null {
  const text = raw.replace(/〇/g, "零");
  if (/^[0-9]+$/.test(text)) return Number(text);
  const ten = text.indexOf("十");
  if (ten === -1) {
    let value = 0;
    for (const char of text) {
      const digit = DIGITS.indexOf(char);
      if (digit < 0) return null;
      value = value * 10 + digit;
    }
    return text === "" ? null : value;
  }
  const head = text.slice(0, ten);
  const tail = text.slice(ten + 1);
  if (head.length > 1 || tail.length > 1) return null;
  const tens = head === "" ? 1 : DIGITS.indexOf(head);
  const units = tail === "" ? 0 : DIGITS.indexOf(tail);
  return tens < 0 || units < 0 ? null : tens * 10 + units;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number | null, month: number): number {
  if (month === 2) return isLeapYear(year ?? 2000) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** True only for a real calendar date. A missing year is checked against a leap year. */
export function isCalendarDate(year: number | null, month: number, day: number): boolean {
  if (year !== null && (year < 1900 || year > 2100)) return false;
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function formatLocalDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function strip(text: string): string {
  return text.replace(NOISE, "");
}

/**
 * Mail clients add a subject, a signature and the quoted message to what the sender wrote. None of it is the diary,
 * and an address must never be shown. Drops the quote and everything after it, then every line holding an address.
 */
export function removeMailNoise(lines: readonly string[]): string[] {
  const cut = lines.findIndex((line, index) => index > 0 && QUOTE_START.test(line));
  const kept = cut < 0 ? [...lines] : lines.slice(0, cut);
  return kept.filter((line) => !ADDRESS.test(line));
}

function isCatLine(line: string, catNames: readonly string[]): boolean {
  const key = strip(line.replace(REPLY_PREFIX, ""));
  return key !== "" && catNames.some((name) => strip(name) === key);
}

function matchDatePrefix(line: string): { date: DiaryDate; rest: string } | null {
  const full = FULL_CN.exec(line);
  if (full) {
    const year = full[1] === undefined ? null : chineseNumber(full[1]);
    const month = chineseNumber(full[2] ?? "");
    const day = chineseNumber(full[3] ?? "");
    if (month === null || day === null || (full[1] !== undefined && year === null)) return null;
    return isCalendarDate(year, month, day) ? { date: { year, month, day }, rest: line.slice(full[0].length) } : null;
  }
  const iso = ISO.exec(line);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    return isCalendarDate(year, month, day) ? { date: { year, month, day }, rest: line.slice(iso[0].length) } : null;
  }
  const short = SHORT.exec(line);
  if (short) {
    const month = Number(short[1]);
    const day = Number(short[2]);
    return isCalendarDate(null, month, day) ? { date: { year: null, month, day }, rest: line.slice(short[0].length) } : null;
  }
  return null;
}

export function parseDiary(raw: string, catNames: readonly string[]): ParsedDiary {
  const lines = removeMailNoise(normalizeDiaryText(raw).split("\n"));
  let index = 0;
  const skipBlank = () => {
    while (index < lines.length && (lines[index] ?? "").trim() === "") index += 1;
  };
  skipBlank();
  let catLine: string | null = null;
  if (index < lines.length && isCatLine(lines[index] ?? "", catNames)) {
    catLine = (lines[index] ?? "").trim();
    index += 1;
    skipBlank();
  }
  let date: DiaryDate | null = null;
  if (index < lines.length) {
    const found = matchDatePrefix((lines[index] ?? "").trimStart());
    if (found) {
      date = found.date;
      lines[index] = found.rest;
      if (found.rest.trim() === "") index += 1;
    }
  }
  return { catLine, date, body: lines.slice(index).join("\n").trim() };
}

const graphemeSegmenter = new Intl.Segmenter("zh", { granularity: "grapheme" });

/** Splits into user-perceived characters, so an emoji or a ZWJ sequence counts once. */
export function splitGraphemes(text: string): string[] {
  return Array.from(graphemeSegmenter.segment(text), (part) => part.segment);
}

export function countGraphemes(text: string): number {
  return splitGraphemes(text).filter((part) => part.trim() !== "").length;
}

/** Years written as "2026年" or inside an ISO date. Used to find one unambiguous year in a submission. */
export function explicitYears(text: string): number[] {
  const years = new Set<number>();
  for (const match of normalizeDiaryText(text).matchAll(/(?<![0-9])(19[0-9]{2}|20[0-9]{2})\s*(?:年|[-/.](?=[0-9]{1,2}[-/.][0-9]{1,2}))/gu)) {
    years.add(Number(match[1]));
  }
  return [...years];
}

export function receivedYear(receivedAt: Date | string): number | null {
  const date = receivedAt instanceof Date ? receivedAt : new Date(receivedAt);
  if (Number.isNaN(date.getTime())) return null;
  const year = Number(new Intl.DateTimeFormat("en-US", { timeZone: DIARY_TIME_ZONE, year: "numeric" }).format(date));
  return Number.isInteger(year) ? year : null;
}
