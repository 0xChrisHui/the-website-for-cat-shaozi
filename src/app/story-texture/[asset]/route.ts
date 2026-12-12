import { createBlobReader } from "@/lib/adapters/blob";
import { readSiteEnv } from "@/lib/env";
import { storyTexture } from "@/features/public/story/catalog";
import { readPublishedView } from "@/features/public/timeline";
import { approvedReplacementId } from "@/features/review/photo-replacement";
import { readShaoziLaunch } from "@/lib/shaozi-submissions";
import { storyEffectKey } from "@/lib/contracts/shaozi-story";
import { z } from "zod";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const missing = () => new Response(null, { status: 404, headers });

export async function GET(request: Request, { params }: { params: Promise<{ asset: string }> }) {
  const { asset } = await params;
  if (readShaoziLaunch()) {
    const itemId = z.uuid().safeParse(asset.replace(/\.webp$/, ""));
    if (!asset.endsWith(".webp") || !itemId.success) return missing();
    try {
      const { items: [item], sample } = await readPublishedView(itemId.data, true);
      if (sample || !item?.publicMediaRef || !item.storyReady || !item.storyMotion) return missing();
      const env = readSiteEnv();
      const blob = createBlobReader({
        mock: false, token: env.BLOB_READ_WRITE_TOKEN, storeHost: env.BLOB_STORE_HOST, signal: request.signal,
      });
      const key = storyEffectKey(item.currentVersionId, item.storyMotion.digest);
      return new Response(await blob.read(key), { headers: { ...headers, "Content-Type": "image/webp" } });
    } catch {
      return missing();
    }
  }
  const texture = storyTexture(asset);
  if (!texture) return missing();
  const { photo, key, type } = texture;
  try {
    const { items: [item], sample } = await readPublishedView(photo.itemId, true);
    if (sample || !item?.publicMediaRef || item.currentVersionId !== photo.originalVersion ||
      await approvedReplacementId(item.itemId, item.currentVersionId)) return missing();
    const env = readSiteEnv();
    const blob = createBlobReader({
      mock: false, token: env.BLOB_READ_WRITE_TOKEN, storeHost: env.BLOB_STORE_HOST, signal: request.signal,
    });
    return new Response(await blob.read(key), { headers: { ...headers, "Content-Type": type } });
  } catch {
    return missing();
  }
}
