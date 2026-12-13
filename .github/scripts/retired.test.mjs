import { describe, expect, it } from "vitest";
import { isRetiredMigration, retiredMigration } from "./retired.mjs";

const path = "supabase/migrations/" + retiredMigration.name;
const other = "supabase/migrations/20261207052545_memorial_auto_pending_replacement.sql";

describe("retired migration of the reverted PR", () => {
  it("accepts only its own addition and removal at the two reviewed commits", () => {
    expect(isRetiredMigration(retiredMigration.added, "A", path)).toBe(true);
    expect(isRetiredMigration(retiredMigration.removed, "D", path)).toBe(true);
  });

  it("rejects the removal at any other commit", () => {
    expect(isRetiredMigration("0".repeat(40), "D", path)).toBe(false);
    expect(isRetiredMigration(retiredMigration.added, "D", path)).toBe(false);
  });

  it("rejects a different status at the reviewed commits", () => {
    expect(isRetiredMigration(retiredMigration.removed, "A", path)).toBe(false);
    expect(isRetiredMigration(retiredMigration.removed, "M", path)).toBe(false);
  });

  it("never excuses removing another migration", () => {
    expect(isRetiredMigration(retiredMigration.removed, "D", other)).toBe(false);
    expect(isRetiredMigration(retiredMigration.added, "A", other)).toBe(false);
  });
});
