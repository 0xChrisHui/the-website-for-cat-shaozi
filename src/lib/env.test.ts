import { describe, expect, it } from "vitest";
import { readStoryWorkerEnv, storyChildEnv, storyForcedStatic } from "./env";

const base = { STORY_DATA_DIR: "/srv/story", ANTHROPIC_AUTH_TOKEN: "t".repeat(24), ANTHROPIC_BASE_URL: "https://relay.example/proxy" };

describe("readStoryWorkerEnv", () => {
  it("reads the worker settings and applies defaults", () => {
    expect(readStoryWorkerEnv(base)).toMatchObject({ STORY_CLAUDE_BIN: "claude", STORY_CLAUDE_MODEL: "claude-sonnet-5-5", STORY_DATA_DIR: "/srv/story" });
  });

  it("requires an absolute data directory", () => {
    expect(() => readStoryWorkerEnv({ ...base, STORY_DATA_DIR: "relative" })).toThrow("STORY_DATA_DIR");
    expect(() => readStoryWorkerEnv({ ...base, STORY_DATA_DIR: undefined })).toThrow("STORY_DATA_DIR");
  });

  it("requires some credential unless the CLI is logged in itself", () => {
    expect(() => readStoryWorkerEnv({ STORY_DATA_DIR: "/srv/story" })).toThrow("ANTHROPIC");
    expect(readStoryWorkerEnv({ STORY_DATA_DIR: "/srv/story", ANTHROPIC_API_KEY: "k".repeat(24) }).ANTHROPIC_API_KEY).toBeDefined();
    expect(readStoryWorkerEnv({ STORY_DATA_DIR: "/srv/story", STORY_CLAUDE_LOGGED_IN: "1" }).STORY_CLAUDE_BIN).toBe("claude");
  });

  it("only accepts an https relay address", () => {
    expect(() => readStoryWorkerEnv({ ...base, ANTHROPIC_BASE_URL: "http://relay.example" })).toThrow("ANTHROPIC_BASE_URL");
  });
});

describe("storyForcedStatic", () => {
  it("is on only for the exact value 1", () => {
    expect(storyForcedStatic({ STORY_FORCE_STATIC: "1" })).toBe(true);
    for (const value of [undefined, "", "0", "true", "yes"]) expect(storyForcedStatic({ STORY_FORCE_STATIC: value })).toBe(false);
  });
});

describe("storyChildEnv", () => {
  it("keeps only the variables the model command needs", () => {
    const env = storyChildEnv({
      PATH: "/bin", HOME: "/h", ANTHROPIC_AUTH_TOKEN: "t", ANTHROPIC_BASE_URL: "https://r.example",
      WORKER_DATABASE_URL: "postgres://secret", BLOB_READ_WRITE_TOKEN: "b", WORKER_NOTIFY_TOKEN: "n", SAMPLE_SESSION_SECRET: "s",
    });
    expect(Object.keys(env).sort()).toEqual(["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "HOME", "PATH"]);
  });

  it("lets the caller set its own home, and skips empty values", () => {
    expect(storyChildEnv({ HOME: "/old", PATH: "" }, { HOME: "/new" })).toEqual({ HOME: "/new" });
  });
});
