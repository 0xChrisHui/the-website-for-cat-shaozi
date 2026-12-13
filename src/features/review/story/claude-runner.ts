import { spawn, type SpawnOptionsWithStdioTuple, type StdioPipe } from "node:child_process";
import { z } from "zod";
import { PipelineError } from "./pipeline";
import { extractJsonObject } from "./schemas";

export type RunnerConfig = Readonly<{
  /** The executable. In tests, node. */
  bin: string;
  /** Arguments that come before the CLI's own, for example a script path in tests. */
  binArgs?: readonly string[];
  model: string;
  systemPrompt: string;
  /** A directory that holds only the files this run may read. */
  cwd: string;
  env: Readonly<Record<string, string>>;
  timeoutMs: number;
}>;

const envelope = z.object({
  type: z.string(),
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  result: z.string().default(""),
});

const OUTPUT_LIMIT = 2 * 1024 ** 2;
const KILL_AFTER_MS = 5_000;

/** Names the cause without ever repeating what the CLI printed. */
export function classifyFailure(output: string, exitCode: number | null): string {
  if (/accept requests only from clients/i.test(output)) return "relay_forbidden";
  if (/overloaded|rate.?limit|429|529|temporarily unavailable|ECONN|ENOTFOUND|network/i.test(output)) return "model_unavailable";
  if (/401|403|invalid api key|authentication/i.test(output)) return "auth_failed";
  return exitCode === 0 ? "invalid_output" : "model_unavailable";
}

function run(prompt: string, config: RunnerConfig): Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const args: string[] = [
      ...(config.binArgs ?? []),
      "-p", "--model", config.model, "--system-prompt", config.systemPrompt,
      "--tools", "Read", "--allowedTools", "Read", "--output-format", "json",
      "--no-session-persistence", "--disable-slash-commands", "--strict-mcp-config",
    ];
    const options: SpawnOptionsWithStdioTuple<StdioPipe, StdioPipe, StdioPipe> = {
      cwd: config.cwd, env: { ...config.env } as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true,
    };
    const child = spawn(config.bin, args, options);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const stop = (signal: NodeJS.Signals) => {
      try {
        if (process.platform !== "win32" && child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop("SIGTERM");
      setTimeout(() => stop("SIGKILL"), KILL_AFTER_MS).unref();
    }, config.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => { if (stdout.length < OUTPUT_LIMIT) stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { if (stderr.length < OUTPUT_LIMIT) stderr += chunk.toString("utf8"); });
    child.on("error", () => { clearTimeout(timer); reject(new PipelineError("model_unavailable")); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ stdout, stderr, code, timedOut }); });
    // The prompt carries diary text, so it goes through stdin and never appears in a process list.
    child.stdin.on("error", () => undefined);
    child.stdin.end(prompt);
  });
}

/** One call. Returns the model reply text, or throws a PipelineError naming the cause. */
export async function askClaude(prompt: string, config: RunnerConfig): Promise<string> {
  const { stdout, stderr, code, timedOut } = await run(prompt, config);
  if (timedOut) throw new PipelineError("timeout");
  let parsed: z.infer<typeof envelope> | null = null;
  try {
    const candidate = envelope.safeParse(JSON.parse(stdout));
    parsed = candidate.success ? candidate.data : null;
  } catch {
    parsed = null;
  }
  if (!parsed) throw new PipelineError(classifyFailure(stdout + "\n" + stderr, code));
  if (parsed.is_error || (parsed.subtype && parsed.subtype !== "success") || code !== 0) {
    throw new PipelineError(classifyFailure(parsed.result + "\n" + stderr, code));
  }
  return parsed.result;
}

/**
 * Asks for one JSON object and validates it. If the first reply is unusable it asks once more,
 * naming the kind of problem but never echoing the reply.
 */
export async function askForJson<T>(prompt: string, schema: z.ZodType<T>, config: RunnerConfig): Promise<T> {
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await askClaude(attempt === 0 ? prompt : `${prompt}\n\n上一次的回复${problem}。只输出一个合法的 JSON 对象，不要任何其他文字。`, config);
    const object = extractJsonObject(reply);
    if (object === null) {
      problem = "不是合法的 JSON";
      continue;
    }
    const checked = schema.safeParse(object);
    if (checked.success) return checked.data;
    problem = "的字段不符合要求：" + checked.error.issues.slice(0, 4).map((issue) => issue.path.join(".") || "(根)").join("、");
  }
  throw new PipelineError("invalid_output");
}
