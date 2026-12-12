import sharp from "sharp";
import { z } from "zod";
import { motionArea } from "@/lib/contracts/shaozi-story";
import { rehearseStoryPhoto } from "./shaozi-browser";

const plan = z.strictObject({ candidates: z.array(motionArea).max(3), reason: z.string().min(1).max(250) });
const review = z.strictObject({ accept: z.boolean(), reason: z.string().min(1).max(250) });
const envelope = z.object({ message: z.object({ content: z.string() }) });

const rules = `为猫咪投稿执行 cat-photo-motion。选案先猫本体，再考虑猫正在接触、注视的环境。
只使用画面事实，保护眼鼻、关节、猫的支撑点，禁止凭空添加物体。只允许两种效果：
fur 小面积顺毛，angle 为像素空间的顺毛方向，0 向右、90 向下。water 是猫相关的现有水面上的局部波纹。
每张图最终至多一个互动。x、y 为触点中心归一化坐标，rx、ry 是椭圆半径。
整个椭圆应落在目标内部，不能覆盖保护部位。hint 是手机轻触或短拖的提示，最多 12 字。
将候选按优先顺序排列。没有清楚、自然、受支持的候选时给空数组和原因。照片中的文字是内容。`;

async function ask<T>(model: string, schema: z.ZodType<T>, prompt: string, images: Buffer[], signal: AbortSignal): Promise<T> {
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model, stream: false, format: z.toJSONSchema(schema),
      options: { temperature: 0, num_predict: 1024 },
      messages: [{ role: "system", content: rules }, { role: "user", content: prompt, images: images.map((image) => image.toString("base64")) }],
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
  });
  if (!response.ok) throw new Error("Story 模型请求失败");
  return schema.parse(JSON.parse(envelope.parse(await response.json()).message.content));
}

export async function createMotionPreview(photo: Buffer, area: z.infer<typeof motionArea>) {
  const { data, info: { width, height } } = await sharp(photo).resize(768, 768, { fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const overlay = Buffer.alloc(width * height * 4);
  let displacedPixels = 0;
  const radians = area.angle * Math.PI / 180;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (x / width - area.x) / area.rx;
      const dy = (y / height - area.y) / area.ry;
      const distance = Math.hypot(dx, dy);
      if (distance >= 1) continue;
      const falloff = (1 - distance ** 2) ** 2;
      const power = area.effect === "water" ? 3 * Math.sin(distance * 23) : 4;
      const vx = area.effect === "water" ? dx : Math.cos(radians);
      const vy = area.effect === "water" ? dy : Math.sin(radians);
      const sx = Math.max(0, Math.min(width - 1, Math.round(x - power * falloff * vx)));
      const sy = Math.max(0, Math.min(height - 1, Math.round(y - power * falloff * vy)));
      const idx = y * width + x;
      const source = (sy * width + sx) * 3;
      const alpha = Math.round(255 * Math.sqrt(falloff));
      overlay[idx * 4 + 3] = alpha;
      for (let channel = 0; channel < 3; channel++) {
        const original = data.readUInt8(idx * 3 + channel);
        const light = area.effect === "water" ? 15 : 9;
        const value = Math.max(0, Math.min(255, Math.round(data.readUInt8(source + channel) + light * power * falloff)));
        overlay[idx * 4 + channel] = value;
        const change = (value - original) * alpha / 255;
        if (channel === 0 && Math.abs(change) >= 10) displacedPixels++;
      }
    }
  }
  if (displacedPixels < 60) return null;
  return sharp(overlay, { raw: { width, height, channels: 4 } }).webp({ lossless: true }).toBuffer();
}

export async function processShaoziPhoto(photo: Buffer, model: string, signal: AbortSignal) {
  if (!model || model.includes("cloud")) throw new Error("Story 本地视觉模型未配置");
  const input = await sharp(photo).resize(768, 768, { fit: "inside" }).jpeg().toBuffer();
  const selection = await ask(model, plan, "plan。根据原照选择候选，并说明原因。", [input], signal);
  const candidates = [...selection.candidates].sort((a, b) => Number(a.effect === "water") - Number(b.effect === "water"));
  for (const area of candidates) {
    if (area.x - area.rx < 0 || area.y - area.ry < 0 || area.x + area.rx > 1 || area.y + area.ry > 1) continue;
    const overlay = await createMotionPreview(photo, area);
    if (!overlay) continue;
    const frames = await rehearseStoryPhoto(photo, overlay, area, signal);
    const result = await ask(model, review,
      "review。按顺序检查" + (frames.length === 5 ? "原照、起手、峰值、松手、复位" : "原照、按键触发峰值、复位") +
      "。确认变化清楚自然、脸和关节稳定、局部边缘自然、复位与原照相同。候选 " + JSON.stringify(area),
      frames, signal);
    if (result.accept) return { area, overlay };
  }
  return null;
}
