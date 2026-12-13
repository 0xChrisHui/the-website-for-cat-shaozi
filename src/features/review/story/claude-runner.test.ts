import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { askClaude, askForJson, classifyFailure, type RunnerConfig } from "./claude-runner";
import { PipelineError } from "./pipeline";

const fake = fileURLToPath(new URL("./testing/fake-claude.mjs", import.meta.url));
const dirs: string[] = [];

function sandbox(scenario: unknown, over: Partial<RunnerConfig> = {}): RunnerConfig {
  const cwd = mkdtempSync(join(tmpdir(), "fake-claude-"));
  dirs.push(cwd);
  writeFileSync(join(cwd, "scenario.json"), JSON.stringify(scenario));
  return {
    bin: process.execPath, binArgs: [fake], model: "claude-sonnet-5-5", systemPrompt: "SYSTEM", cwd,
    env: {}, timeoutMs: 15_000, ...over,
  };
}
const calls = (config: RunnerConfig) =>
  readFileSync(join(config.cwd, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; stdin: string; env: string[] });
const code = async (promise: Promise<unknown>) => promise.then(() => "no error", (error: unknown) => (error instanceof PipelineError ? error.code : String(error)));

afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const schema = z.object({ answer: z.number() });

describe("askClaude", () => {
  it("returns the reply text", async () => {
    expect(await askClaude("hi", sandbox({ mode: "ok", result: "你好" }))).toBe("你好");
  });

  it("sends the prompt through stdin only, never as an argument", async () => {
    const config = sandbox({ mode: "ok", result: "ok" });
    await askClaude("私密日记内容", config);
    const [call] = calls(config);
    expect(call?.stdin).toBe("私密日记内容");
    expect(call?.args.join(" ")).not.toContain("私密日记内容");
  });

  it("limits the tools, drops sessions and skips extra servers and commands", async () => {
    const config = sandbox({ mode: "ok", result: "ok" });
    await askClaude("x", config);
    const args = calls(config)[0]!.args;
    expect(args).toEqual(expect.arrayContaining(["-p", "--tools", "Read", "--allowedTools", "Read", "--output-format", "json", "--no-session-persistence", "--disable-slash-commands", "--strict-mcp-config"]));
    expect(args[args.indexOf("--model") + 1]).toBe("claude-sonnet-5-5");
    expect(args[args.indexOf("--system-prompt") + 1]).toBe("SYSTEM");
  });

  it("passes the child only the variables it was given", async () => {
    const config = sandbox({ mode: "ok", result: "ok" }, { env: { ANTHROPIC_AUTH_TOKEN: "t", ANTHROPIC_BASE_URL: "https://relay.example" } });
    await askClaude("x", config);
    const env = calls(config)[0]!.env;
    expect(env).toEqual(expect.arrayContaining(["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]));
    expect(env).not.toContain("WORKER_DATABASE_URL");
    expect(env).not.toContain("BLOB_READ_WRITE_TOKEN");
  });

  it("names the cause of each kind of failure", async () => {
    expect(await code(askClaude("x", sandbox({ mode: "error-envelope", result: "Claude models currently accept requests only from clients such as Claude Code" })))).toBe("relay_forbidden");
    expect(await code(askClaude("x", sandbox({ mode: "error-envelope", result: "API Error: 529 overloaded" })))).toBe("model_unavailable");
    expect(await code(askClaude("x", sandbox({ mode: "exit", code: 1, stderr: "something" })))).toBe("model_unavailable");
    expect(await code(askClaude("x", sandbox({ mode: "no-json" })))).toBe("invalid_output");
    expect(await code(askClaude("x", sandbox({ mode: "error-envelope", result: "401 invalid api key" })))).toBe("auth_failed");
  });

  it("stops a run that takes too long", async () => {
    expect(await code(askClaude("x", sandbox({ mode: "sleep", ms: 30_000 }, { timeoutMs: 400 })))).toBe("timeout");
  });

  it("reports a missing executable as unavailable", async () => {
    expect(await code(askClaude("x", sandbox({ mode: "ok", result: "x" }, { bin: join(tmpdir(), "no-such-binary-xyz"), binArgs: [] })))).toBe("model_unavailable");
  });
});

describe("askForJson", () => {
  it("reads and validates the object", async () => {
    expect(await askForJson("x", schema, sandbox({ mode: "ok", result: '```json\n{"answer": 7}\n```' }))).toEqual({ answer: 7 });
  });

  it("asks once more when the first reply is unusable, without repeating it", async () => {
    const config = sandbox({ steps: [{ mode: "ok", result: "不是 JSON SECRET-REPLY" }, { mode: "ok", result: '{"answer": 1}' }] });
    expect(await askForJson("原始提示", schema, config)).toEqual({ answer: 1 });
    const second = calls(config)[1]!.stdin;
    expect(second).toContain("原始提示");
    expect(second).toContain("不是合法的 JSON");
    expect(second).not.toContain("SECRET-REPLY");
  });

  it("names the fields that failed validation, and gives up after the second reply", async () => {
    const config = sandbox({ steps: [{ mode: "ok", result: '{"answer":"x"}' }, { mode: "ok", result: '{"answer":"y"}' }] });
    expect(await code(askForJson("p", schema, config))).toBe("invalid_output");
    expect(calls(config)[1]!.stdin).toContain("answer");
  });
});

describe("classifyFailure", () => {
  it("classifies by the text, defaulting by exit status", () => {
    expect(classifyFailure("", 0)).toBe("invalid_output");
    expect(classifyFailure("", 1)).toBe("model_unavailable");
  });
});
