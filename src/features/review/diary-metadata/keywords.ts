import { countGraphemes, splitGraphemes } from "@/features/public/diary/parse";
import { PHOTO_NAME_MAX, TAG_LIMIT, TITLE_MAX } from "./rules";
import { STOPWORDS } from "./stopwords";

export type Keyword = Readonly<{ word: string; start: number; end: number; score: number }>;

const wordSegmenter = new Intl.Segmenter("zh-Hans", { granularity: "word" });
const LOCATIVE_END = /[上里下边旁前后]$/u;
/** A full stop, or a space: writers who skip punctuation still pause where they type a space. */
const SENTENCE_SPLIT = /[。！？!?\s]/u;
const EDGE_NOISE_START = /^[\p{P}\p{S}\p{Z}\p{Cf}\s]+/u;
const EDGE_NOISE_END = /[\p{P}\p{S}\p{Z}\p{Cf}\s]+$/u;

/**
 * Picks the most telling words of a diary. Deterministic: score, then earlier position.
 * `exclude` holds names (the cat) that never make a keyword.
 */
export function extractKeywords(body: string, exclude: readonly string[], limit = TAG_LIMIT): Keyword[] {
  const counts = new Map<string, { start: number; end: number; count: number }>();
  for (const part of wordSegmenter.segment(body)) {
    const word = part.segment;
    if (!part.isWordLike || countGraphemes(word) < 2) continue;
    if (STOPWORDS.has(word) || exclude.includes(word) || !/\p{L}/u.test(word)) continue;
    const seen = counts.get(word);
    if (seen) seen.count += 1;
    else counts.set(word, { start: part.index, end: part.index + word.length, count: 1 });
  }
  return [...counts.entries()]
    .map(([word, info]) => ({
      word,
      start: info.start,
      end: info.end,
      score: info.count * 3 + Math.min(countGraphemes(word), 4) + (info.start < 40 ? 1 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.start - b.start)
    .slice(0, limit);
}

function clip(text: string, max: number): string {
  const parts = splitGraphemes(text);
  return parts.length <= max ? text : parts.slice(0, max).join("");
}

/**
 * A short name for the photo. Prefers a natural phrase from the text ("床上的王座"),
 * falls back to the best single keyword, and is null when there is no keyword.
 */
export function photoNameFrom(body: string, keywords: readonly Keyword[]): string | null {
  const ordered = [...keywords].sort((a, b) => a.start - b.start);
  const first = ordered[0];
  if (!first) return null;
  const last = ordered.length > 1 ? ordered[ordered.length - 1] : undefined;
  if (!last) return clip(first.word, PHOTO_NAME_MAX);
  const between = body.slice(first.end, last.start);
  if (countGraphemes(between) <= 1 && !/[。！？!?\n]/u.test(between)) {
    return clip(body.slice(first.start, last.end), PHOTO_NAME_MAX);
  }
  if (LOCATIVE_END.test(first.word) && !SENTENCE_SPLIT.test(between)) {
    return clip(`${first.word}的${last.word}`, PHOTO_NAME_MAX);
  }
  const best = [...keywords][0];
  return clip((best ?? first).word, PHOTO_NAME_MAX);
}

/**
 * The first clause of the text, trimmed of edge punctuation and emoji, cut at a word boundary.
 * The clause is kept whole, subject included, so the title never reads as a fragment.
 * A clause that is only the cat's name says nothing, so it falls back.
 */
export function titleFrom(body: string, catNames: readonly string[], fallback: string | null): string | null {
  const first = (body.split(SENTENCE_SPLIT).find((piece) => piece.trim() !== "") ?? "").trim();
  const clause = first.replace(EDGE_NOISE_START, "").replace(EDGE_NOISE_END, "");
  if (countGraphemes(clause) < 2 || catNames.includes(clause)) return fallback;
  if (countGraphemes(clause) <= TITLE_MAX) return clause;
  let title = "";
  for (const part of wordSegmenter.segment(clause)) {
    if (countGraphemes(title + part.segment) > TITLE_MAX) break;
    title += part.segment;
  }
  title = title.replace(EDGE_NOISE_END, "");
  return countGraphemes(title) >= 2 ? title : fallback;
}
