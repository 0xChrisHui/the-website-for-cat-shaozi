import { redirect } from "next/navigation";
import { readPublicSample, readSample } from "@/features/foundation/samples";
import { requireMaintainer } from "@/lib/supabase/server";
import { SampleIntake, type SampleIntakeParams } from "./sample-intake";

export const dynamic = "force-dynamic";

export default async function IntakePage({ searchParams }: { searchParams: Promise<SampleIntakeParams> }) {
  if (await readSample()) {
    const { draft, date } = await searchParams;
    return <SampleIntake draft={draft} date={date} />;
  }

  if (await readPublicSample()) {
    return <>
      <h1 className="font-heading text-2xl">投稿待办</h1>
      <p>暂无可查看的投稿数据。</p>
    </>;
  }

  if (!(await requireMaintainer())) redirect("/maintain/login");
  redirect("/maintain");
}
