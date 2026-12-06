import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { readPublicSample, readSample } from "@/features/foundation/samples";
import { requireMaintainer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function IntakeDraftPage({ params }: { params: Promise<{ submissionId: string }> }) {
  if (await readSample() || await readPublicSample()) notFound();
  if (!(await requireMaintainer())) redirect("/maintain/login");

  const { submissionId } = await params;
  if (!z.uuid().safeParse(submissionId).success) notFound();
  redirect("/maintain?" + new URLSearchParams({ entry: submissionId }));
}
