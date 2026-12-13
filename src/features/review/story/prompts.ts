import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { motionCapabilities, type MotionConfig } from "@/features/public/story/motion-config";
import type { HistoryEntry, RehearsalResult } from "./pipeline";

const PROMPT_FILE = "src/features/review/story/prompt/system.zh-CN.md";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** The owner's motion prompt, word for word. Its hash is stored with every result, so a change in rules is visible. */
export function loadSystemPrompt(root: string = process.cwd()) {
  const text = readFileSync(join(root, PROMPT_FILE), "utf8");
  return { text, version: sha(text).slice(0, 16) };
}

/** A stable name for a photo that carries nothing about it. Real identifiers never go into a prompt. */
export const photoRef = (versionId: string) => "photo-" + sha(versionId).slice(0, 10);

export type PhotoInput = Readonly<{
  versionId: string;
  /** A file name inside the run's working directory. */
  imageFile: string;
  width: number;
  height: number;
  caption: string | null;
  tried: readonly HistoryEntry[];
}>;

const shared = (input: PhotoInput) => ({
  photo_id: photoRef(input.versionId),
  image_path: input.imageFile,
  image_size: { width: input.width, height: input.height },
  caption: input.caption ? input.caption.slice(0, 200) : null,
  display: { fit: "the whole photo is shown, never cropped", mobile_width_css_px: 390, desktop_width_css_px: 1100 },
  tried: input.tried.map(({ candidate, effect, idea, reason }) => ({ candidate, effect, idea, reason })),
});

const FOOTER = "只输出一个合法的 JSON 对象，不要 Markdown、解释或其他文字。";

export function planPrompt(input: PhotoInput): string {
  const body = { phase: "plan", ...shared(input), capabilities: motionCapabilities() };
  return [
    "阶段：plan。请先用 Read 工具查看 image_path 指向的原照，再选案。",
    "effect_id 只能用 capabilities 列出的效果。params 的字段名和范围必须与 capabilities 一致，hotspot.anchor 必须落在 region 内。",
    "tried 里是已经失败的候选，不要重复同样的效果和区域。没有合适的效果就返回 decision 为 static。",
    JSON.stringify(body),
    FOOTER,
  ].join("\n");
}

export type ReviewInput = PhotoInput & Readonly<{ config: MotionConfig; rehearsal: RehearsalResult; wanted: readonly string[] }>;

export function reviewPrompt(input: ReviewInput): string {
  const body = {
    phase: "review",
    ...shared(input),
    selected: input.config,
    // The frames sit next to the photo. Original, start of the gesture, peak, release and reset, on a phone and on a desktop.
    frames: input.rehearsal.frames.map((file) => basename(file)),
    objective_checks: input.rehearsal.metrics,
    objective_checks_passed: input.rehearsal.passed,
    requested_evidence: input.wanted,
  };
  return [
    "阶段：review。请用 Read 工具查看 image_path 的原照和 frames 里的每一帧，对照检查，只报告你实际看到的内容。",
    "frames 都是真实页面里运行的结果。缺少关键帧就返回 needs_evidence 并在 missing_evidence 列出缺项。验收通过才返回 accept。",
    JSON.stringify(body),
    FOOTER,
  ].join("\n");
}
