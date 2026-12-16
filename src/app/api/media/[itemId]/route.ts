import { approvedReplacementId, readReplacementBytes } from "@/features/review/photo-replacement";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { createBlobReader } from "@/lib/adapters/blob";
import { readSiteEnv } from "@/lib/env";
import { displayKey } from "@/features/public/media-key";
import { readPublishedView } from "@/features/public/timeline";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
// 公开照片地址已带版本与替换图编号，可缓存：撤下后最多延迟约 1 小时（浏览器 5 分钟）。样例与错误不缓存。
const publicPhotoHeaders = { "Cache-Control": "public, max-age=300, s-maxage=3600", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request, { params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  const missing = () => new Response(null, { status: 404, headers });
  if (!z.uuid().safeParse(itemId).success) return missing();
  const { items: [item], sample } = await readPublishedView(itemId);
  if (!item?.publicMediaRef) return missing();
  const photoHeaders = sample ? headers : publicPhotoHeaders;
  try {
    const replacement = await approvedReplacementId(item.itemId, item.currentVersionId);
    if (replacement) {
      const bytes = await readReplacementBytes(item.itemId, item.currentVersionId, replacement, sample, request.signal);
      if (bytes) return new Response(new Uint8Array(bytes), { headers: { ...photoHeaders, "Content-Type": "image/webp" } });
      request.signal.throwIfAborted();
    }
    const env = readSiteEnv();
    const reader = createBlobReader({
      mock: false, token: env.BLOB_READ_WRITE_TOKEN, storeHost: env.BLOB_STORE_HOST, signal: request.signal,
    });
    const body = sample
      ? new Uint8Array(await readFile(join(process.cwd(), "src/features/public/photos/nap.webp")))
      : await reader.read(displayKey(item.itemId, item.currentVersionId));
    return new Response(body, { headers: { ...photoHeaders, "Content-Type": "image/webp" } });
  } catch {
    return missing();
  }
}
