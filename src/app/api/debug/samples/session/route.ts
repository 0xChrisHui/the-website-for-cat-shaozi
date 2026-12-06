import { timingSafeEqual } from "node:crypto";
import { diagnosticsEnabled, readSiteEnv } from "@/lib/env";
import { hidden, sameOrigin, writeSample } from "@/features/foundation/samples";

export async function POST(request: Request) {
  if (!diagnosticsEnabled() || !sameOrigin(request.headers)) return hidden();
  const secret = readSiteEnv().VERCEL_AUTOMATION_BYPASS_SECRET;
  if (!secret) return hidden();

  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + secret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return hidden();

  const sample = await writeSample();
  return sample ? Response.json({ runId: sample.runId }, { headers: { "cache-control": "private, no-store" } }) : hidden();
}
