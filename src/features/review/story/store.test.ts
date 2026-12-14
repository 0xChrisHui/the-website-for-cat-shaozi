import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import { readMotionConfig } from "@/features/public/story/motion-config";
import type { MotionRow } from "./pipeline";
import { claimOne, discover, rowStore } from "./store";

type Reply = { rows?: unknown[]; rowCount?: number } | Error;
function fakeDb(replies: Reply[]) {
  const queue = [...replies];
  const query = vi.fn<(sql: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>>(async () => {
    const next = queue.shift() ?? { rows: [], rowCount: 0 };
    if (next instanceof Error) throw next;
    return { rows: next.rows ?? [], rowCount: next.rowCount ?? (next.rows?.length ?? 0) };
  });
  return { db: { query } as unknown as PoolClient, sql: () => query.mock.calls.map(([text]) => String(text).replace(/\s+/g, " ").trim()), values: (index: number) => query.mock.calls[index]?.[1] ?? [] };
}

const row = (over: Partial<MotionRow> = {}): MotionRow => ({
  versionId: "v1", itemId: "i1", stage: "planning", candidate: 0, evidenceRounds: 0, attempts: 0, plan: null, config: null, history: [], evidence: null, ...over,
});
const config = readMotionConfig({
  version: 1, effect: "fabric_pull", region: [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]], anchor: [0.4, 0.4], hint: "轻拉", max_pull_px: 70, strength: 0.8,
})!;

describe("discover", () => {
  it("queues public photos once, skips replaced ones, and reports how many were new", async () => {
    const { db, sql, values } = fakeDb([{ rowCount: 2 }]);
    expect(await discover(db, "abcdef0123456789")).toBe(2);
    const text = sql()[0]!;
    expect(text).toContain("on conflict (version_id) do nothing");
    expect(text).toContain("review_photo_replacements");
    expect(text).toContain("not s.album_only");
    expect(text).toContain("a.published and a.public_view");
    expect(values(0)).toEqual(["abcdef0123456789", "stage0-grok"]);
  });
});

describe("claimOne", () => {
  it("returns nothing when no row is due", async () => {
    expect(await claimOne(fakeDb([{ rows: [] }]).db)).toBeNull();
  });

  it("leases one row without letting two workers share it", async () => {
    const { db, sql } = fakeDb([{ rows: [{ version_id: "v1", item_id: "i1", stage: "planning", candidate: 1, evidence_rounds: 0, attempts: 2, plan: null, config: null, history: [{ candidate: 0, effect: "fur_stroke", idea: null, reason: "gate_leak" }], evidence: null, lease: "2026-12-13 00:15:00+00" }] }]);
    const claimed = await claimOne(db);
    expect(claimed?.lease).toBe("2026-12-13 00:15:00+00");
    expect(claimed?.row).toMatchObject({ versionId: "v1", attempts: 2, candidate: 1, history: [{ reason: "gate_leak" }] });
    expect(sql()[0]).toContain("for update skip locked");
    expect(sql()[0]).toContain("lease_until is null or lease_until < now()");
  });

  it("copes with stored values that no longer validate", async () => {
    const { db } = fakeDb([{ rows: [{ version_id: "v1", item_id: "i1", stage: "reviewing", candidate: 0, evidence_rounds: 0, attempts: 0, plan: { junk: true }, config: { junk: true }, history: "nonsense", evidence: null, lease: "x" }] }]);
    expect((await claimOne(db))?.row).toMatchObject({ plan: null, config: null, history: [] });
  });
});

describe("rowStore.save", () => {
  it("writes only while the lease is ours, and keeps the new lease", async () => {
    const { db, sql, values } = fakeDb([{ rows: [{ lease: "L2" }] }, { rows: [{ lease: "L3" }] }]);
    const store = rowStore(db, "L1");
    const saved = await store.save(row(), { stage: "rehearsing", config });
    expect(saved).toMatchObject({ stage: "rehearsing", config: { effect: "fabric_pull" } });
    expect(sql()[0]).toContain("where version_id = $1 and lease_until = $2::timestamptz");
    expect(values(0)[1]).toBe("L1");
    await store.save(row(), { stage: "reviewing" });
    expect(values(1)[1]).toBe("L2");
  });

  it("returns null when the row is no longer ours", async () => {
    expect(await rowStore(fakeDb([{ rows: [] }]).db, "L1").save(row(), { stage: "reviewing" })).toBeNull();
  });

  it("releases the lease for a retry and records the cause", async () => {
    const { db, values } = fakeDb([{ rows: [{ lease: "L2" }] }]);
    const wait = new Date("2026-12-13T01:00:00Z");
    await rowStore(db, "L1").save(row(), { attempts: 1, errorCode: "timeout", nextAttemptAt: wait });
    expect(values(0)[10]).toBe(wait.toISOString());
    expect(values(0)[11]).toBe("timeout");
  });

  it("never writes the retry fields into the row it hands back", async () => {
    const saved = await rowStore(fakeDb([{ rows: [{ lease: "L2" }] }]).db, "L1").save(row(), { attempts: 1, errorCode: "timeout", nextAttemptAt: new Date() });
    expect(Object.keys(saved ?? {})).not.toContain("nextAttemptAt");
    expect(Object.keys(saved ?? {})).not.toContain("errorCode");
  });
});

describe("rowStore.publish", () => {
  it("publishes in one transaction after confirming the version is still current and public", async () => {
    const { db, sql } = fakeDb([{}, { rowCount: 1 }, { rowCount: 1 }, {}]);
    expect(await rowStore(db, "L1").publish(row(), { outcome: "motion", config, reason: "accepted" })).toBe("published");
    expect(sql().map((text) => text.split(" ")[0])).toEqual(["begin", "select", "update", "commit"]);
    expect(sql()[1]).toContain("a.published and a.public_view");
    expect(sql()[1]).toContain("not s.album_only");
    expect(sql()[2]).toContain("plan = null");
  });

  it("stores no configuration for a static result", async () => {
    const { db, values } = fakeDb([{}, { rowCount: 1 }, { rowCount: 1 }, {}]);
    await rowStore(db, "L1").publish(row(), { outcome: "static", reason: "plan_static" });
    expect(values(2)[2]).toBe("static");
    expect(values(2)[4]).toBeNull();
  });

  it("marks the row superseded when the version is no longer current", async () => {
    const { db, sql } = fakeDb([{}, { rowCount: 0 }, { rowCount: 1 }, {}]);
    expect(await rowStore(db, "L1").publish(row(), { outcome: "static", reason: "plan_static" })).toBe("superseded");
    expect(sql()[2]).toContain("stage = 'superseded'");
    expect(sql().at(-1)).toBe("commit");
  });

  it("rolls back when the lease was lost", async () => {
    const { db, sql } = fakeDb([{}, { rowCount: 1 }, { rowCount: 0 }, {}]);
    expect(await rowStore(db, "L1").publish(row(), { outcome: "static", reason: "plan_static" })).toBe("lost");
    expect(sql().at(-1)).toBe("rollback");
  });

  it("rolls back and rethrows when a statement fails", async () => {
    const { db, sql } = fakeDb([{}, new Error("db down"), {}]);
    await expect(rowStore(db, "L1").publish(row(), { outcome: "static", reason: "plan_static" })).rejects.toThrow("db down");
    expect(sql().at(-1)).toBe("rollback");
  });
});

describe("empty values", () => {
  it("are written as SQL null, never as the JSON text null (the column checks reject it)", async () => {
    const { db, values } = fakeDb([{ rows: [{ lease: "L2" }] }]);
    await rowStore(db, "L1").save(row({ plan: null, config: null, evidence: null }), { stage: "planning" });
    const [, , , , , , plan, config, history, evidence] = values(0);
    expect(plan).toBeNull();
    expect(config).toBeNull();
    expect(evidence).toBeNull();
    expect(history).toBe("[]");
  });

  it("still writes real values as JSON", async () => {
    const { db, values } = fakeDb([{ rows: [{ lease: "L2" }] }]);
    await rowStore(db, "L1").save(row(), { stage: "rehearsing", config, evidence: ["反向抚摸"] });
    const [, , , , , , , savedConfig, , savedEvidence] = values(0);
    expect(JSON.parse(String(savedConfig))).toMatchObject({ effect: "fabric_pull" });
    expect(JSON.parse(String(savedEvidence))).toEqual(["反向抚摸"]);
  });
});
