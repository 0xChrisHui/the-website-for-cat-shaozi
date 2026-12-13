import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PipelineError, type MotionRow, type Result, type Store } from "./pipeline";
import { handleClaimed, type Context } from "./worker";

const fake = fileURLToPath(new URL("./testing/fake-claude.mjs", import.meta.url));
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const region = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]];
const renderReply = JSON.stringify({
  photo_id: "x", phase: "plan", decision: "render", observation: "猫蜷着", reason: "毛向清楚", qa_status: "pending",
  selected: {
    target: "cat", effect_id: "fur_stroke", region, protect: [],
    params: { grain: [1, 0], max_shift_px: 6, settle_ms: 1500, hover_ms: 800 },
    hotspot: { style_id: "ring-dot-v1", anchor: [0.4, 0.4], hint: "顺着背毛轻抚" },
  },
});
const staticReply = JSON.stringify({ photo_id: "x", phase: "plan", decision: "static", selected: null, qa_status: "not_applicable" });
const acceptReply = JSON.stringify({ photo_id: "x", phase: "review", decision: "accept", observed: "自然", issues: [], next_candidate: null, missing_evidence: [] });

const row: MotionRow = { versionId: "v1", itemId: "i1", stage: "planning", candidate: 0, evidenceRounds: 0, attempts: 0, plan: null, config: null, history: [], evidence: null };

function build(options: { replies: string[]; readPhoto?: Context["readPhoto"]; rehearse?: Context["rehearse"] }) {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "story-worker-"));
  roots.push(sandboxRoot);
  const published: Result[] = [];
  const saves: unknown[] = [];
  const seenFiles: string[][] = [];
  let reply = 0;
  const store: Store = {
    async save(current, patch) { saves.push(patch); return { ...current, ...patch } as MotionRow; },
    async publish(_row, result) { published.push(result); return "published"; },
  };
  const notify = vi.fn(async () => undefined);
  const ctx: Context = {
    sandboxRoot,
    readPhoto: options.readPhoto ?? (async () => ({ bytes: new Uint8Array([1, 2, 3]), mime: "image/webp", width: 640, height: 480 })),
    readCaption: async () => "团子在床上",
    runner: (cwd, timeoutMs) => {
      // Every model call gets the next scripted reply, through the real runner and the fake command line.
      seenFiles.push(readdirSync(cwd));
      writeFileSync(join(cwd, "scenario.json"), JSON.stringify({ mode: "ok", result: options.replies[Math.min(reply, options.replies.length - 1)] }));
      reply += 1;
      return { bin: process.execPath, binArgs: [fake], model: "claude-sonnet-5-5", systemPrompt: "SYSTEM", cwd, env: {}, timeoutMs };
    },
    rehearse: options.rehearse ?? (async () => ({ passed: true, failures: [], metrics: [], frames: ["x.png"] })),
    storeFor: () => store,
    notify,
    now: () => new Date("2026-12-13T00:00:00Z"),
    random: () => 0.5,
    log: () => undefined,
  };
  return { ctx, sandboxRoot, published, saves, seenFiles, notify };
}
const claim = { row, lease: "L1" };

describe("handleClaimed", () => {
  it("plans, rehearses, reviews and publishes an accepted effect", async () => {
    const h = build({ replies: [renderReply, acceptReply] });
    expect(await handleClaimed(h.ctx, claim)).toBe("published:motion:accepted");
    expect(h.published[0]).toMatchObject({ outcome: "motion", config: { effect: "fur_stroke", hint: "顺着背毛轻抚" } });
  });

  it("publishes the original when the model finds nothing suitable", async () => {
    const h = build({ replies: [staticReply] });
    expect(await handleClaimed(h.ctx, claim)).toBe("published:static:plan_static");
  });

  it("gives the model the photo and the caption, and nothing else in its working directory", async () => {
    const h = build({ replies: [staticReply] });
    await handleClaimed(h.ctx, claim);
    expect(h.seenFiles[0]).toEqual(["photo.webp"]);
  });

  it("leaves nothing of the photo behind, on success and on failure", async () => {
    const ok = build({ replies: [renderReply, acceptReply] });
    await handleClaimed(ok.ctx, claim);
    expect(readdirSync(ok.sandboxRoot)).toEqual([]);

    const broken = build({ replies: [renderReply], rehearse: async () => { throw new PipelineError("browser_crash"); } });
    await handleClaimed(broken.ctx, claim);
    expect(readdirSync(broken.sandboxRoot)).toEqual([]);
  });

  it("retries later when the photo cannot be read, without calling the model", async () => {
    const h = build({ replies: [staticReply], readPhoto: async () => { throw new Error("blob down"); } });
    expect(await handleClaimed(h.ctx, claim)).toBe("retry:image_unreadable");
    expect(h.seenFiles).toEqual([]);
    expect(h.published).toEqual([]);
  });

  it("retries later on a browser failure", async () => {
    const h = build({ replies: [renderReply], rehearse: async () => { throw new PipelineError("browser_unavailable"); } });
    expect(await handleClaimed(h.ctx, claim)).toBe("retry:browser_unavailable");
  });

  it("falls back to the original and tells somebody after the last attempt", async () => {
    const h = build({ replies: [renderReply], rehearse: async () => { throw new PipelineError("browser_crash"); } });
    expect(await handleClaimed(h.ctx, { row: { ...row, attempts: 5 }, lease: "L1" })).toBe("published:static:technical_exhausted");
    expect(h.notify).toHaveBeenCalledWith(expect.stringContaining("technical_exhausted"));
  });

  it("never puts the real identifier or the diary into a notification", async () => {
    const h = build({ replies: [renderReply], rehearse: async () => { throw new PipelineError("browser_crash"); } });
    await handleClaimed(h.ctx, { row: { ...row, attempts: 5 }, lease: "L1" });
    for (const [message] of h.notify.mock.calls as unknown as string[][]) {
      expect(message).not.toContain("v1");
      expect(message).not.toContain("团子");
    }
  });
});

describe("the fake command line", () => {
  it("is the one the runner tests use", () => {
    expect(readFileSync(fake, "utf8")).toContain("scenario.json");
  });
});
