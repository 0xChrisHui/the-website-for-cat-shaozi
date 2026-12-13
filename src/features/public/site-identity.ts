/**
 * The only place that names the cat and the public site copy.
 * Extraction, the Story and the album all read from here.
 */
export const SITE_IDENTITY = {
  catName: "勺子",
  storyTitle: "勺子的故事",
  albumTitle: "勺子的相册",
  emptyStory: "故事整理中",
  emptyAlbum: "暂无公开照片。",
  loadFailed: "暂时无法加载",
} as const;

/** Names that may appear on the first line of a diary and are not part of its text. */
export const CAT_NAMES: readonly string[] = [SITE_IDENTITY.catName];
