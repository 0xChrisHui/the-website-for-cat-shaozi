import { sameOrigin } from "@/features/foundation/samples";
import { InvalidReplacement, ReplacementTooLarge } from "@/features/review/replacement-image";
import { readPrivateReplacement, ReplacementConflict, ReplacementUnavailable, stagePhotoReplacement } from "@/features/review/photo-replacement";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
type Context = { params: Promise<{ submissionId: string }> };

function target(submissionId: string, query: URLSearchParams) {
  return { submissionId, itemId: query.get("item") ?? "", versionId: query.get("version") ?? "" };
}

export async function GET(request: Request, { params }: Context) {
  const { submissionId } = await params;
  const query = new URL(request.url).searchParams;
  const bytes = await readPrivateReplacement(target(submissionId, query), query.get("id"), request.signal).catch(() => null);
  return bytes ? new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "image/webp" } })
    : new Response(null, { status: 404, headers });
}

export async function POST(request: Request, { params }: Context) {
  const error = (status: number, message: string) => Response.json({ ok: false, message }, { status, headers });
  if (!sameOrigin(request.headers)) return error(404, "照片不可用。");
  const { submissionId } = await params;
  const query = new URL(request.url).searchParams;
  try {
    const id = await stagePhotoReplacement(target(submissionId, query), query.get("token"), request);
    return Response.json({ ok: true, id, message: "替换图片已准备好。" }, { status: 201, headers });
  } catch (cause) {
    if (cause instanceof ReplacementUnavailable) return error(404, "照片不可用。");
    if (cause instanceof ReplacementConflict) return error(409, "记录已更新，请刷新后重试。");
    if (cause instanceof ReplacementTooLarge) return error(413, "图片须小于或等于 4 MB。");
    if (cause instanceof InvalidReplacement) return error(400, "请选择有效的单帧 JPEG、PNG 或 WebP 图片。");
    return error(503, "暂时无法保存图片，请稍后重试。");
  }
}
