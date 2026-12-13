const prefix = "supabase/migrations/";

// PR #83 added this migration and its reviewed revert (#85) removed it again. The pair counts as never shipped,
// so replays skip both ends. Nothing else may be removed.
export const retiredMigration = Object.freeze({
  name: "20261212120000_memorial_shaozi_story.sql",
  added: "c76c24b0f7faa7fc09e4ae9aee6b2f931d065114",
  removed: "603bbbd45112ff061531df4037ae78db7a84d784",
});

export function isRetiredMigration(sha, status, path) {
  return path === prefix + retiredMigration.name &&
    ((status === "A" && sha === retiredMigration.added) || (status === "D" && sha === retiredMigration.removed));
}
