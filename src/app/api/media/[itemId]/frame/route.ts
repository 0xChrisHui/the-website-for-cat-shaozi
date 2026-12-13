import { frameForStory } from "@/features/public/story/frame";
import { GET as readPublicPhoto } from "../route";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

/**
 * The same public photo as the media route, in the shape the story engine needs. It calls the media route,
 * so which photos are public, withdrawn or replaced is decided in exactly one place.
 */
export async function GET(request: Request, context: { params: Promise<{ itemId: string }> }) {
  const response = await readPublicPhoto(request, context);
  if (!response.ok) return response;
  try {
    const framed = await frameForStory(new Uint8Array(await response.arrayBuffer()));
    return new Response(new Uint8Array(framed), { headers: { ...headers, "Content-Type": "image/webp" } });
  } catch {
    return new Response(null, { status: 404, headers });
  }
}
