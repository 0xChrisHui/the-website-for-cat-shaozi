import { describe, expect, it } from "vitest";
import { extractJsonObject, planSchema, reviewSchema, toMotionConfig } from "./schemas";

const region = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]];
const selected = {
  target: "cat", effect_id: "fur_stroke", region, protect: ["脸"], gesture: "short_drag",
  params: { grain: [1, 0], max_shift_px: 6, settle_ms: 1500, hover_ms: 800 },
  hotspot: { style_id: "ring-dot-v1", anchor: [0.4, 0.4], hint: "顺着背毛轻抚" },
};
const plan = { photo_id: "p1", phase: "plan", decision: "render", observation: "猫蜷着", candidates: [], selected, reason: "毛向清楚", qa_status: "pending" };

describe("planSchema", () => {
  it("accepts a render plan and a static plan", () => {
    expect(planSchema.safeParse(plan).success).toBe(true);
    expect(planSchema.safeParse({ ...plan, decision: "static", selected: null, qa_status: "not_applicable" }).success).toBe(true);
  });

  it("rejects a render without a choice and a static with one", () => {
    expect(planSchema.safeParse({ ...plan, selected: null }).success).toBe(false);
    expect(planSchema.safeParse({ ...plan, decision: "static" }).success).toBe(false);
  });

  it("rejects the wrong phase, a missing hotspot style and absurd text", () => {
    expect(planSchema.safeParse({ ...plan, phase: "review" }).success).toBe(false);
    expect(planSchema.safeParse({ ...plan, selected: { ...selected, hotspot: { ...selected.hotspot, style_id: "star" } } }).success).toBe(false);
    expect(planSchema.safeParse({ ...plan, observation: "x".repeat(2100) }).success).toBe(false);
  });

  it("accepts a sentence or a list for the notes a model writes for people", () => {
    const sentence = planSchema.parse({ ...plan, selected: { ...selected, protect: "固定眼、鼻、嘴和脸部轮廓。" + "x".repeat(300) } });
    expect(Array.isArray(sentence.selected?.protect)).toBe(true);
    expect(sentence.selected?.protect).toHaveLength(1);
    expect(planSchema.parse({ ...plan, selected: { ...selected, protect: ["脸", "爪"] } }).selected?.protect).toEqual(["脸", "爪"]);
  });

  it("drops fields it does not know instead of trusting them", () => {
    const parsed = planSchema.parse({ ...plan, surprise: "<script>", selected: { ...selected, assets: ["x.webp"] } });
    expect(JSON.stringify(parsed)).not.toContain("surprise");
    expect(JSON.stringify(parsed)).not.toContain("x.webp");
  });
});

describe("reviewSchema", () => {
  const review = { photo_id: "p1", phase: "review", decision: "accept", observed: "自然", issues: [], next_candidate: null, missing_evidence: [] };

  it("accepts each decision", () => {
    for (const decision of ["accept", "try_next", "static"]) expect(reviewSchema.safeParse({ ...review, decision }).success).toBe(true);
    expect(reviewSchema.safeParse({ ...review, decision: "needs_evidence", missing_evidence: ["反向抚摸"] }).success).toBe(true);
  });

  it("requires needs_evidence to say what is missing, and rejects unknown decisions", () => {
    expect(reviewSchema.safeParse({ ...review, decision: "needs_evidence" }).success).toBe(false);
    expect(reviewSchema.safeParse({ ...review, decision: "maybe" }).success).toBe(false);
  });
});

describe("toMotionConfig", () => {
  const parsed = planSchema.parse(plan).selected!;

  it("builds a valid configuration from the choice", () => {
    expect(toMotionConfig(parsed)).toMatchObject({ effect: "fur_stroke", hint: "顺着背毛轻抚", anchor: [0.4, 0.4] });
  });

  it("accepts the short effect names", () => {
    expect(toMotionConfig({ ...parsed, effect_id: "fur" })?.effect).toBe("fur_stroke");
  });

  it("returns null for an unknown effect, out-of-range params or an anchor outside the region", () => {
    expect(toMotionConfig({ ...parsed, effect_id: "page_curl" })).toBeNull();
    expect(toMotionConfig({ ...parsed, params: { ...parsed.params, max_shift_px: 99 } })).toBeNull();
    expect(toMotionConfig({ ...parsed, hotspot: { ...parsed.hotspot, anchor: [0.9, 0.9] } })).toBeNull();
  });

  it("never lets a model smuggle extra keys into the page configuration", () => {
    expect(toMotionConfig({ ...parsed, params: { ...parsed.params, assets: { a: "b" } } })).toBeNull();
  });
});

describe("extractJsonObject", () => {
  it("reads a bare object, a fenced one and one inside a sentence", () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('```json\n{"a":{"b":"}"}}\n```')).toEqual({ a: { b: "}" } });
    expect(extractJsonObject('好的，结果如下：{"a":1} 谢谢')).toEqual({ a: 1 });
  });

  it("returns null when there is no complete object", () => {
    expect(extractJsonObject("没有对象")).toBeNull();
    expect(extractJsonObject('{"a":')).toBeNull();
    expect(extractJsonObject("{not json}")).toBeNull();
  });
});
