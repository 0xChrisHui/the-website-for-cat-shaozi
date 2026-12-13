import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import sharp from "sharp";
import { parseDiary } from "@/features/public/diary/parse";
import { CAT_NAMES } from "@/features/public/site-identity";
import { createNotifier } from "@/features/foundation/alerts";
import { reviewDisplayBlob } from "@/features/intake/review-display";
import { displayKey } from "@/features/public/media-key";
import { readStoryWorkerEnv, readWorkerEnv, storyChildEnv } from "@/lib/env";
import { workerDatabase } from "@/lib/supabase/database";
import { askForJson, type RunnerConfig } from "./claude-runner";
import { PipelineError, processRow, type Deps, type MotionRow, type RehearsalResult, type Store } from "./pipeline";
import { loadSystemPrompt, planPrompt, reviewPrompt, type PhotoInput } from "./prompts";
import { rehearse } from "./rehearsal";
import { planSchema, reviewSchema } from "./schemas";
import { claimOne, discover, rowStore } from "./store";

const POLL_MS = 30_000;
const PLAN_TIMEOUT_MS = 180_000;
const REVIEW_TIMEOUT_MS = 240_000;

export type Photo = Readonly<{ bytes: Uint8Array; mime: string; width: number; height: number }>;

/** Everything a claimed row needs from the outside. Injected, so the flow can be tested without any service. */
export type Context = Readonly<{
  sandboxRoot: string;
  readPhoto(row: MotionRow): Promise<Photo>;
  readCaption(row: MotionRow): Promise<string | null>;
  runner(cwd: string, timeoutMs: number): RunnerConfig;
  rehearse: typeof rehearse;
  storeFor(lease: string): Store;
  notify(message: string): Promise<void>;
  chromiumPath?: string;
  now(): Date;
  random(): number;
  log(line: string): void;
}>;

const hash = (versionId: string) => createHash("sha256").update(versionId).digest("hex").slice(0, 8);

/** Processes one leased row. The working directory holds the photo and the frames only while this runs. */
export async function handleClaimed(ctx: Context, claimed: { row: MotionRow; lease: string }): Promise<string> {
  const { row } = claimed;
  const cwd = join(ctx.sandboxRoot, hash(row.versionId) + "-" + Date.now());
  await mkdir(cwd, { recursive: true });
  try {
    const store = ctx.storeFor(claimed.lease);
    let photo: Photo;
    try {
      photo = await ctx.readPhoto(row);
    } catch (error) {
      const code = error instanceof PipelineError ? error.code : "image_unreadable";
      return await processRow({ ...failingDeps(code), store, now: ctx.now, random: ctx.random, notify: (event) => ctx.notify(`Story ${event}`) }, row);
    }
    const imageFile = "photo.webp";
    await writeFile(join(cwd, imageFile), photo.bytes);
    const caption = await ctx.readCaption(row).catch(() => null);
    const input = (current: MotionRow): PhotoInput => ({
      versionId: current.versionId, imageFile, width: photo.width, height: photo.height, caption, tried: current.history,
    });
    const deps: Deps = {
      store,
      plan: (current) => askForJson(planPrompt(input(current)), planSchema, ctx.runner(cwd, PLAN_TIMEOUT_MS)),
      review: (current, rehearsal: RehearsalResult) =>
        askForJson(
          reviewPrompt({ ...input(current), config: current.config!, rehearsal, wanted: Array.isArray(current.evidence) ? (current.evidence as string[]) : [] }),
          reviewSchema, ctx.runner(cwd, REVIEW_TIMEOUT_MS),
        ),
      rehearse: (_current, config, wanted) => ctx.rehearse({ photo: { bytes: photo.bytes, mime: photo.mime }, config, outDir: cwd, chromiumPath: ctx.chromiumPath, wanted }),
      notify: async (event) => ctx.notify(`Story ${event} (${hash(row.versionId)})`),
      now: ctx.now,
      random: ctx.random,
    };
    return await processRow(deps, row);
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Deps that fail the same way every time. Used when the photo cannot even be read. */
function failingDeps(code: string): Pick<Deps, "plan" | "review" | "rehearse"> {
  const fail = async (): Promise<never> => { throw new PipelineError(code); };
  return { plan: fail, review: fail, rehearse: fail };
}

async function readCaptionFor(db: PoolClient, row: MotionRow): Promise<string | null> {
  const { rows } = await db.query<{ diary_text: string | null }>(`
    select v.diary_text
    from items photo
    join items diary on diary.submission_id = photo.submission_id and diary.kind = 'diary' and diary.withdrawn_at is null
    join lateral (select diary_text from item_versions where item_id = diary.id order by version desc limit 1) v on true
    where photo.id = $1 order by diary.position limit 1
  `, [row.itemId]);
  const body = parseDiary(rows[0]?.diary_text ?? "", CAT_NAMES).body;
  return body ? body.slice(0, 200) : null;
}

/** The long-running service: one process per environment, one photo at a time. */
export async function runStoryWorker() {
  const worker = readWorkerEnv();
  const story = readStoryWorkerEnv();
  if (!worker.BLOB_READ_WRITE_TOKEN || !worker.BLOB_STORE_HOST) throw new Error("BLOB_READ_WRITE_TOKEN, BLOB_STORE_HOST");
  const { pool, schema } = workerDatabase();
  const db = await pool.connect();
  const stop = new AbortController();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => stop.abort());

  const { rows: [lock] } = await db.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtextextended($1, 0)) as ok", ["memorial-story:" + schema]);
  if (!lock?.ok) {
    console.warn("Story worker already running for this schema");
    db.release();
    return;
  }

  const prompt = loadSystemPrompt();
  const blob = reviewDisplayBlob(worker.BLOB_READ_WRITE_TOKEN, worker.BLOB_STORE_HOST);
  const notifier = createNotifier(worker);
  const sandboxRoot = join(story.STORY_DATA_DIR, "work");
  await mkdir(sandboxRoot, { recursive: true });
  await mkdir(join(story.STORY_DATA_DIR, "home"), { recursive: true });

  const ctx: Context = {
    sandboxRoot,
    async readPhoto(row) {
      const bytes = await blob.read(displayKey(row.itemId, row.versionId), stop.signal);
      if (!bytes) throw new PipelineError("image_unreadable");
      const meta = await sharp(bytes).metadata();
      if (!meta.width || !meta.height) throw new PipelineError("image_unreadable");
      return { bytes, mime: "image/webp", width: meta.width, height: meta.height };
    },
    readCaption: (row) => readCaptionFor(db, row),
    runner: (cwd, timeoutMs) => ({
      bin: story.STORY_CLAUDE_BIN, model: story.STORY_CLAUDE_MODEL, systemPrompt: prompt.text, cwd, timeoutMs,
      env: storyChildEnv(undefined, { HOME: join(story.STORY_DATA_DIR, "home"), CLAUDE_CONFIG_DIR: join(story.STORY_DATA_DIR, "home", ".claude") }),
    }),
    rehearse,
    storeFor: (lease) => rowStore(db, lease),
    notify: (message) => notifier.send(message),
    chromiumPath: story.STORY_CHROMIUM_PATH,
    now: () => new Date(),
    random: Math.random,
    log: (line) => console.log(line),
  };

  console.log(`Story worker started (${worker.instance}) prompt ${prompt.version}`);
  while (!stop.signal.aborted) {
    try {
      const queued = await discover(db, prompt.version);
      if (queued) ctx.log(`queued ${queued}`);
      const claimed = await claimOne(db);
      if (!claimed) {
        await delay(POLL_MS, undefined, { signal: stop.signal }).catch(() => undefined);
        continue;
      }
      ctx.log(`${hash(claimed.row.versionId)} ${await handleClaimed(ctx, claimed)}`);
    } catch {
      // The database or the network hiccuped. Nothing was half-published, so wait and look again.
      console.warn("Story worker will retry");
      await delay(POLL_MS, undefined, { signal: stop.signal }).catch(() => undefined);
    }
  }
  await db.query("select pg_advisory_unlock(hashtextextended($1, 0))", ["memorial-story:" + schema]).catch(() => undefined);
  db.release();
  await pool.end().catch(() => undefined);
}
