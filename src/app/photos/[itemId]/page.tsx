import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { readPublishedView } from "@/features/public/timeline";

export default async function PhotoPage({ params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  if (!z.uuid().safeParse(itemId).success) notFound();
  const { items: [item] } = await readPublishedView(itemId, true);
  if (!item?.publicMediaRef) notFound();

  return <section className="space-y-4 py-6">
    <Link href="/photos" className="underline">返回照片</Link>
    <h1 className="font-heading text-3xl font-semibold wrap-anywhere">{item.title || "照片"}</h1>
    <Image unoptimized src={item.publicMediaRef} width={800} height={600} alt={item.title || "照片"}
      className="h-auto w-full rounded-lg" />
    {item.localDate && <time dateTime={item.localDate}>{item.localDate}</time>}
    {item.caption && <p className="whitespace-pre-wrap wrap-anywhere">{item.caption}</p>}
  </section>;
}
