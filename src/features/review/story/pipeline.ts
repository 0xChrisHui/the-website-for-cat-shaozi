import type { MotionConfig } from "@/features/public/story/motion-config";
import { toMotionConfig, type Plan, type Review } from "./schemas";

/** How hard the pipeline tries before it gives up on an effect and shows the original photo. */
export const LIMITS = {
  candidates: 3,
  evidenceRounds: 2,
  attempts: 6,
  backoffMinutes: [1, 2, 4, 8, 16, 32],
  relayForbiddenMinutes: 60,
} as const;

export type Stage = "queued" | "planning" | "rehearsing" | "reviewing" | "published" | "superseded";
export type HistoryEntry = { candidate: number; effect: string | null; idea: string | null; reason: string };

export type MotionRow = Readonly<{
  versionId: string;
  itemId: string;
  stage: Stage;
  candidate: number;
  evidenceRounds: number;
  attempts: number;
  plan: Plan | null;
  config: MotionConfig | null;
  history: readonly HistoryEntry[];
  /** Evidence the review asked for and the last rehearsal produced. */
  evidence: unknown;
}>;

export type Patch = Partial<Omit<MotionRow, "versionId" | "itemId">> & { nextAttemptAt?: Date; errorCode?: string | null };
export type Result = { outcome: "motion"; config: MotionConfig; reason: "accepted" } | { outcome: "static"; reason: string };

export type RehearsalResult = Readonly<{ passed: boolean; failures: readonly string[]; metrics: unknown; frames: readonly string[] }>;

export interface Store {
  /** Saves progress only while the lease is still ours. Returns the updated row, or null when somebody else owns it now. */
  save(row: MotionRow, patch: Patch): Promise<MotionRow | null>;
  /** Publishes in one transaction after re-checking that the version is still the current approved public one. */
  publish(row: MotionRow, result: Result): Promise<"published" | "superseded" | "lost">;
}

export interface Deps {
  store: Store;
  plan(row: MotionRow): Promise<Plan>;
  review(row: MotionRow, rehearsal: RehearsalResult): Promise<Review>;
  rehearse(row: MotionRow, config: MotionConfig, wanted: readonly string[]): Promise<RehearsalResult>;
  notify?(event: "technical_exhausted" | "relay_forbidden", row: MotionRow): Promise<void>;
  now(): Date;
  /** Between 0 and 1. Injected so backoff is testable. */
  random(): number;
}

export class PipelineError extends Error {
  constructor(public readonly code: string, message = code) {
    super(message);
  }
}

export function backoffMinutes(attempts: number, code: string, random: number): number {
  const base = code === "relay_forbidden"
    ? LIMITS.relayForbiddenMinutes
    : LIMITS.backoffMinutes[Math.min(attempts, LIMITS.backoffMinutes.length) - 1] ?? 32;
  return base * (0.8 + 0.4 * random);
}

/** Moves one row as far as it can. Returns what happened, for logs. Never throws. */
export async function processRow(deps: Deps, start: MotionRow): Promise<string> {
  let row = start;
  const move = async (patch: Patch) => {
    const saved = await deps.store.save(row, patch);
    if (saved) row = saved;
    return saved !== null;
  };
  const finish = async (result: Result) => {
    const state = await deps.store.publish(row, result);
    return state === "published" ? `published:${result.outcome}:${result.reason}` : state;
  };
  const failCandidate = async (reason: string, idea: string | null = null) => {
    const entry: HistoryEntry = { candidate: row.candidate, effect: row.config?.effect ?? null, idea, reason };
    const candidate = row.candidate + 1;
    if (candidate >= LIMITS.candidates) {
      row = { ...row, history: [...row.history, entry] };
      return finish({ outcome: "static", reason: "candidates_exhausted" });
    }
    const moved = await move({ stage: "planning", candidate, evidenceRounds: 0, plan: null, config: null, evidence: null, history: [...row.history, entry] });
    return moved ? null : "lost";
  };

  for (let step = 0; step < 40; step += 1) {
    try {
      if (row.stage === "queued" || row.stage === "planning") {
        const plan = await deps.plan(row);
        if (plan.decision === "static" || !plan.selected) return await finish({ outcome: "static", reason: "plan_static" });
        const config = toMotionConfig(plan.selected);
        if (!config) {
          const done = await failCandidate("invalid_config", plan.selected.effect_id);
          if (done) return done;
          continue;
        }
        if (!(await move({ stage: "rehearsing", plan, config, evidence: null }))) return "lost";
        continue;
      }
      if (row.stage === "rehearsing" && row.config) {
        const wanted = Array.isArray(row.evidence) ? (row.evidence as string[]) : [];
        const rehearsal = await deps.rehearse(row, row.config, wanted);
        if (!rehearsal.passed) {
          const done = await failCandidate("gate_" + (rehearsal.failures[0] ?? "failed"), row.plan?.selected?.effect_id ?? null);
          if (done) return done;
          continue;
        }
        if (!(await move({ stage: "reviewing", evidence: { rehearsal } }))) return "lost";
        continue;
      }
      if (row.stage === "reviewing" && row.config) {
        const rehearsal = (row.evidence as { rehearsal?: RehearsalResult } | null)?.rehearsal;
        if (!rehearsal) {
          if (!(await move({ stage: "rehearsing" }))) return "lost";
          continue;
        }
        const review = await deps.review(row, rehearsal);
        if (review.decision === "accept") return await finish({ outcome: "motion", config: row.config, reason: "accepted" });
        if (review.decision === "static") return await finish({ outcome: "static", reason: "review_static" });
        if (review.decision === "needs_evidence" && row.evidenceRounds < LIMITS.evidenceRounds) {
          if (!(await move({ stage: "rehearsing", evidenceRounds: row.evidenceRounds + 1, evidence: review.missing_evidence }))) return "lost";
          continue;
        }
        const done = await failCandidate(review.decision === "needs_evidence" ? "evidence_unavailable" : "review_try_next", review.next_candidate?.idea ?? null);
        if (done) return done;
        continue;
      }
      return `idle:${row.stage}`;
    } catch (error) {
      const code = error instanceof PipelineError ? error.code : "unexpected";
      const attempts = row.attempts + 1;
      if (attempts >= LIMITS.attempts) {
        await deps.notify?.("technical_exhausted", row).catch(() => undefined);
        return await finish({ outcome: "static", reason: "technical_exhausted" });
      }
      if (code === "relay_forbidden") await deps.notify?.("relay_forbidden", row).catch(() => undefined);
      const wait = backoffMinutes(attempts, code, deps.random());
      await move({ attempts, errorCode: code, nextAttemptAt: new Date(deps.now().getTime() + wait * 60_000) });
      return `retry:${code}`;
    }
  }
  return "stalled";
}

