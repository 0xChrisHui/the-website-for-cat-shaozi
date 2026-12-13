/** Tunable constants for diary field extraction. Change them here only. */

/** A diary with at least this many non-blank graphemes (after removing the cat line and date) is "long". */
export const LONG_DIARY_MIN_GRAPHEMES = 40;
/** Longest photo name, in graphemes. */
export const PHOTO_NAME_MAX = 12;
/** Longest title, in graphemes. */
export const TITLE_MAX = 16;
/** How many keywords are kept as tags. */
export const TAG_LIMIT = 3;
/** Bump when the rules change, so stored results can be told apart. */
export const EXTRACTOR_VERSION = 1;
