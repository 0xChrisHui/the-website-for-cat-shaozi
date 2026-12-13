// A stand-in for the claude command line, used only by tests. It reads scenario.json from its working directory.
import { appendFileSync, readFileSync } from "node:fs";

const scenario = JSON.parse(readFileSync("scenario.json", "utf8"));
let stdin = "";
for await (const chunk of process.stdin) stdin += chunk;

// Record what this run was given, so a test can check the arguments, the prompt channel and the environment.
appendFileSync("calls.jsonl", JSON.stringify({ args: process.argv.slice(2), stdin, env: Object.keys(process.env) }) + "\n");
const calls = readFileSync("calls.jsonl", "utf8").trim().split("\n").length;
const reply = (result, extra = {}) => process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result, num_turns: 1, ...extra }));

const step = Array.isArray(scenario.steps) ? scenario.steps[Math.min(calls, scenario.steps.length) - 1] : scenario;
switch (step.mode) {
  case "ok": reply(step.result); break;
  case "error-envelope": reply(step.result ?? "boom", { is_error: true, subtype: "error_during_execution" }); break;
  case "no-json": process.stdout.write("this is not json"); break;
  case "exit": process.stderr.write(step.stderr ?? ""); process.exit(step.code ?? 1); break;
  case "sleep": await new Promise((resolve) => setTimeout(resolve, step.ms ?? 60000)); break;
  default: process.exit(2);
}
