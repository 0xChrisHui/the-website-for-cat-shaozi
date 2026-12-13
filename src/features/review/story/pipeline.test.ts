import { describe, expect, it, vi } from "vitest";
import { LIMITS, PipelineError, backoffMinutes, processRow, type Deps, type MotionRow, type Patch, type RehearsalResult, type Result } from "./pipeline";
import { planSchema, reviewSchema, type Plan, type Review } from "./schemas";

const region = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]];
const selected = (over: Record<string, unknown> = {}) => ({
  target: "cat", effect_id: "fur_stroke", region, protect: [],
  params: { grain: [1, 0], max_shift_px: 6, settle_ms: 1500, hover_ms: 800 },
  hotspot: { style_id: "ring-dot-v1", anchor: [0.4, 0.4], hint: "顺着背毛轻抚" }, ...over,
});
const renderPlan = (over: Record<string, unknown> = {}): Plan =>
  planSchema.parse({ photo_id: "p", phase: "plan", decision: "render", selected: selected(over) });
const staticPlan = (): Plan => planSchema.parse({ photo_id: "p", phase: "plan", decision: "static", selected: null, qa_status: "not_applicable" });
const review = (decision: Review["decision"], extra: Record<string, unknown> = {}): Review =>
  reviewSchema.parse({ photo_id: "p", phase: "review", decision, ...extra });
const passed: RehearsalResult = { passed: true, failures: [], metrics: {}, frames: ["a.png"] };
const failed = (reason: string): RehearsalResult => ({ passed: false, failures: [reason], metrics: {}, frames: [] });

const baseRow = (over: Partial<MotionRow> = {}): MotionRow => ({
  versionId: "v1", itemId: "i1", stage: "queued", candidate: 0, evidenceRounds: 0, attempts: 0,
  plan: null, config: null, history: [], evidence: null, ...over,
});

function harness(script: {
  plans?: Plan[];
  rehearsals?: (RehearsalResult | Error)[];
  reviews?: (Review | Error)[];
  publish?: "published" | "superseded" | "lost";
  loseLeaseAfter?: number;
}) {
  const plans = [...(script.plans ?? [])];
  const rehearsals = [...(script.rehearsals ?? [])];
  const reviews = [...(script.reviews ?? [])];
  const saves: { patch: Patch; at: number }[] = [];
  const published: Result[] = [];
  const seenHistory: number[] = [];
  const notify = vi.fn(async () => undefined);
  const next = <T,>(queue: (T | Error)[], name: string): T => {
    const value = queue.shift();
    if (value === undefined) throw new Error(`script ran out of ${name}`);
    if (value instanceof Error) throw value;
    return value;
  };
  const deps: Deps = {
    store: {
      async save(row, patch) {
        if (script.loseLeaseAfter !== undefined && saves.length >= script.loseLeaseAfter) return null;
        saves.push({ patch, at: saves.length });
        const { nextAttemptAt: _a, errorCode: _b, ...fields } = patch;
        void _a; void _b;
        return { ...row, ...fields };
      },
      async publish(_row, result) {
        published.push(result);
        return script.publish ?? "published";
      },
    },
    plan: async (row) => { seenHistory.push(row.history.length); return next(plans, "plans"); },
    review: async () => next(reviews, "reviews"),
    rehearse: async () => next(rehearsals, "rehearsals"),
    notify,
    now: () => new Date("2026-12-13T00:00:00Z"),
    random: () => 0.5,
  };
  return { deps, saves, published, notify, seenHistory, plans, rehearsals, reviews };
}

describe("the normal paths", () => {
  it("publishes the original when the plan finds no suitable effect, without rehearsing", async () => {
    const h = harness({ plans: [staticPlan()] });
    expect(await processRow(h.deps, baseRow())).toBe("published:static:plan_static");
    expect(h.published).toEqual([{ outcome: "static", reason: "plan_static" }]);
  });

  it("publishes the effect once it is made, rehearsed and accepted", async () => {
    const h = harness({ plans: [renderPlan()], rehearsals: [passed], reviews: [review("accept")] });
    expect(await processRow(h.deps, baseRow())).toBe("published:motion:accepted");
    expect(h.published[0]).toMatchObject({ outcome: "motion", config: { effect: "fur_stroke" } });
  });

  it("publishes the original when the review says there is no good effect", async () => {
    const h = harness({ plans: [renderPlan()], rehearsals: [passed], reviews: [review("static")] });
    expect(await processRow(h.deps, baseRow())).toBe("published:static:review_static");
  });
});

describe("a candidate that does not work", () => {
  it("tries the next candidate, and tells the next plan what already failed", async () => {
    const h = harness({
      plans: [renderPlan(), renderPlan({ effect_id: "fabric_pull", params: { max_pull_px: 70, strength: 0.8 } })],
      rehearsals: [failed("leak"), passed], reviews: [review("accept")],
    });
    expect(await processRow(h.deps, baseRow())).toBe("published:motion:accepted");
    expect(h.seenHistory).toEqual([0, 1]);
    expect(h.published[0]).toMatchObject({ config: { effect: "fabric_pull" } });
  });

  it("goes on after a review that asks for the next candidate", async () => {
    const h = harness({ plans: [renderPlan(), staticPlan()], rehearsals: [passed], reviews: [review("try_next")] });
    expect(await processRow(h.deps, baseRow())).toBe("published:static:plan_static");
    expect(h.seenHistory).toEqual([0, 1]);
  });

  it("counts an invalid configuration from the model as a failed candidate", async () => {
    const h = harness({ plans: [renderPlan({ params: { grain: [1, 0], max_shift_px: 99, settle_ms: 1500, hover_ms: 800 } }), staticPlan()] });
    expect(await processRow(h.deps, baseRow())).toBe("published:static:plan_static");
    expect(h.saves[0]?.patch.history?.[0]?.reason).toBe("invalid_config");
  });

  it("falls back to the original once every candidate is used up", async () => {
    const h = harness({ plans: [renderPlan(), renderPlan(), renderPlan()], rehearsals: [failed("a"), failed("b"), failed("c")] });
    expect(await processRow(h.deps, baseRow())).toBe("published:static:candidates_exhausted");
    expect(h.seenHistory).toHaveLength(LIMITS.candidates);
  });
});

describe("evidence", () => {
  it("rehearses again for the missing evidence, then reviews again", async () => {
    const h = harness({
      plans: [renderPlan()], rehearsals: [passed, passed],
      reviews: [review("needs_evidence", { missing_evidence: ["反向抚摸"] }), review("accept")],
    });
    const wanted: unknown[] = [];
    h.deps.rehearse = async (_row, _config, evidence) => { wanted.push([...evidence]); return passed; };
    expect(await processRow(h.deps, baseRow())).toBe("published:motion:accepted");
    expect(wanted).toEqual([[], ["反向抚摸"]]);
  });

  it("stops asking after two rounds and moves to the next candidate", async () => {
    const ask = () => review("needs_evidence", { missing_evidence: ["x"] });
    const h = harness({
      plans: [renderPlan(), staticPlan()], rehearsals: [passed, passed, passed],
      reviews: [ask(), ask(), ask()],
    });
    expect(await processRow(h.deps, baseRow())).toBe("published:static:plan_static");
    expect(h.saves.some(({ patch }) => patch.history?.[0]?.reason === "evidence_unavailable")).toBe(true);
  });
});

describe("technical failures", () => {
  it("keeps the stage, counts the attempt and waits before trying again", async () => {
    const h = harness({ plans: [new PipelineError("timeout") as unknown as Plan] });
    expect(await processRow(h.deps, baseRow())).toBe("retry:timeout");
    const patch = h.saves.at(-1)!.patch;
    expect(patch.attempts).toBe(1);
    expect(patch.errorCode).toBe("timeout");
    expect(patch.nextAttemptAt!.getTime()).toBeGreaterThan(new Date("2026-12-13T00:00:00Z").getTime());
    expect(h.published).toEqual([]);
  });

  it("treats an unknown error as a technical failure, not a crash", async () => {
    const h = harness({ plans: [new Error("boom") as unknown as Plan] });
    expect(await processRow(h.deps, baseRow())).toBe("retry:unexpected");
  });

  it("gives up after the last attempt, shows the original and tells somebody", async () => {
    const h = harness({ plans: [new PipelineError("model_unavailable") as unknown as Plan] });
    expect(await processRow(h.deps, baseRow({ attempts: LIMITS.attempts - 1 }))).toBe("published:static:technical_exhausted");
    expect(h.notify).toHaveBeenCalledWith("technical_exhausted", expect.anything());
  });

  it("backs off for an hour when the relay refuses, and says so at once", async () => {
    const h = harness({ plans: [new PipelineError("relay_forbidden") as unknown as Plan] });
    await processRow(h.deps, baseRow());
    expect(h.notify).toHaveBeenCalledWith("relay_forbidden", expect.anything());
    const wait = h.saves.at(-1)!.patch.nextAttemptAt!.getTime() - new Date("2026-12-13T00:00:00Z").getTime();
    expect(wait).toBeGreaterThanOrEqual(48 * 60_000);
  });
});

describe("backoff", () => {
  it("doubles from one minute, caps at 32 and stays within 20 percent either side", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => backoffMinutes(n, "timeout", 0.5))).toEqual([1, 2, 4, 8, 16, 32, 32]);
    expect(backoffMinutes(3, "timeout", 0)).toBeCloseTo(3.2);
    expect(backoffMinutes(3, "timeout", 1)).toBeCloseTo(4.8);
    expect(backoffMinutes(1, "relay_forbidden", 0.5)).toBe(60);
  });
});

describe("ownership of the row", () => {
  it("stops quietly when the lease is lost", async () => {
    const h = harness({ plans: [renderPlan()], loseLeaseAfter: 0 });
    expect(await processRow(h.deps, baseRow())).toBe("lost");
    expect(h.published).toEqual([]);
  });

  it("reports a version that is no longer current as superseded", async () => {
    const h = harness({ plans: [staticPlan()], publish: "superseded" });
    expect(await processRow(h.deps, baseRow())).toBe("superseded");
  });
});

describe("resuming after a restart", () => {
  it("does not plan again when the row already has its configuration", async () => {
    const h = harness({ rehearsals: [passed], reviews: [review("accept")] });
    const plan = renderPlan();
    const row = baseRow({ stage: "rehearsing", plan, config: { ...(await import("./schemas")).toMotionConfig(plan.selected!)! } });
    expect(await processRow(h.deps, row)).toBe("published:motion:accepted");
    expect(h.seenHistory).toEqual([]);
  });

  it("goes back to rehearsing when the evidence for a review was lost", async () => {
    const h = harness({ rehearsals: [passed], reviews: [review("accept")] });
    const plan = renderPlan();
    const config = (await import("./schemas")).toMotionConfig(plan.selected!)!;
    expect(await processRow(h.deps, baseRow({ stage: "reviewing", plan, config, evidence: null }))).toBe("published:motion:accepted");
  });

  it("does nothing for a row that is already finished", async () => {
    expect(await processRow(harness({}).deps, baseRow({ stage: "published" }))).toBe("idle:published");
  });
});
