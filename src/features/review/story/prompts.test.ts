import { describe, expect, it } from "vitest";
import { readMotionConfig } from "@/features/public/story/motion-config";
import { loadSystemPrompt, photoRef, planPrompt, reviewPrompt, type PhotoInput } from "./prompts";

const input: PhotoInput = {
  versionId: "11111111-2222-3333-4444-555555555555", imageFile: "photo.webp", width: 1024, height: 768,
  caption: "团子在床上".repeat(80), tried: [{ candidate: 0, effect: "fur_stroke", idea: "抚毛", reason: "gate_leak" }],
};
const config = readMotionConfig({
  version: 1, effect: "fabric_pull", region: [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]], anchor: [0.4, 0.4], hint: "轻拉", max_pull_px: 70, strength: 0.8,
})!;

describe("the system prompt", () => {
  const prompt = loadSystemPrompt();

  it("is the motion prompt, with a stable version", () => {
    expect(prompt.text).toContain("plan");
    expect(prompt.text).toContain("review");
    expect(prompt.version).toMatch(/^[0-9a-f]{16}$/);
    expect(loadSystemPrompt().version).toBe(prompt.version);
  });

  it("does not carry the demo cat", () => {
    expect(prompt.text).not.toMatch(/布丁|buding/i);
  });
});

describe("planPrompt", () => {
  const text = planPrompt(input);
  const json = JSON.parse(text.split("\n").find((line) => line.startsWith("{"))!);

  it("names the photo without any real identifier", () => {
    expect(json.photo_id).toBe(photoRef(input.versionId));
    expect(text).not.toContain(input.versionId);
  });

  it("limits the caption, lists what failed and the capabilities", () => {
    expect(json.caption.length).toBe(200);
    expect(json.tried).toEqual([{ candidate: 0, effect: "fur_stroke", idea: "抚毛", reason: "gate_leak" }]);
    expect(json.capabilities.effects.map((effect: { effect_id: string }) => effect.effect_id)).toContain("glass_bead_drag");
    expect(json.image_path).toBe("photo.webp");
  });

  it("asks for a single JSON object", () => {
    expect(text.trim().endsWith("其他文字。")).toBe(true);
  });
});

describe("reviewPrompt", () => {
  const rehearsal = { passed: true, failures: [], metrics: [{ viewport: "mobile" }], frames: ["D:/work/a/mobile-peak.png", "/srv/x/desktop-reset.png"] };
  const text = reviewPrompt({ ...input, config, rehearsal, wanted: ["反向抚摸"] });
  const json = JSON.parse(text.split("\n").find((line) => line.startsWith("{"))!);

  it("lists the frames by file name only, never by path", () => {
    expect(json.frames).toEqual(["mobile-peak.png", "desktop-reset.png"]);
    expect(text).not.toContain("/srv/x");
  });

  it("carries the chosen configuration, the objective checks and the evidence asked for", () => {
    expect(json.selected.effect).toBe("fabric_pull");
    expect(json.objective_checks_passed).toBe(true);
    expect(json.requested_evidence).toEqual(["反向抚摸"]);
  });
});
