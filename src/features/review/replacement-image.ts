import sharp from "sharp";

const inputLimit = 4 * 1024 * 1024;
const pixelLimit = 36_000_000;
const allowedFormats: Record<string, string> = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };

export class InvalidReplacement extends Error {}
export class ReplacementTooLarge extends InvalidReplacement {}

export async function replacementImage(request: Request) {
  const mime = request.headers.get("content-type")?.split(";")[0]?.toLowerCase().trim();
  const format = mime && allowedFormats[mime];
  if (!format || !request.body) throw new InvalidReplacement();
  if (Number(request.headers.get("content-length")) > inputLimit) throw new ReplacementTooLarge();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > inputLimit) throw new ReplacementTooLarge();
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel();
  }
  try {
    const image = sharp(Buffer.concat(chunks), { limitInputPixels: pixelLimit, failOn: "warning" });
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) !== 1) throw new InvalidReplacement();
    const result = await image.autoOrient().resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer();
    if (result.length > inputLimit) throw new ReplacementTooLarge();
    return result;
  } catch (error) {
    if (error instanceof InvalidReplacement) throw error;
    throw new InvalidReplacement();
  }
}
