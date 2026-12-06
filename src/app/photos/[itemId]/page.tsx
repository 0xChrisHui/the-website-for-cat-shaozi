import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PublicPhoto } from "@/features/public/photo";
import { readPublishedView } from "@/features/public/timeline";
import "@/features/public/memorial.css";

export default async function PhotoPage({ params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  if (!z.uuid().safeParse(itemId).success) notFound();
  const { items: [item] } = await readPublishedView(itemId, true);
  if (!item?.publicMediaRef) notFound();

  return (
    <section className="public-page photo-detail pb-12">
      <Link href="/photos" className="public-text-link"><span aria-hidden="true">←</span> 返回照片</Link>
      <header className="space-y-3 py-5 sm:py-8">
        <h1 className="public-title wrap-anywhere">{item.title || "照片"}</h1>
        {item.localDate && <time className="block tabular-nums text-muted-foreground" dateTime={item.localDate}>{item.localDate}</time>}
      </header>
      <figure>
        <PublicPhoto key={item.currentVersionId} src={item.publicMediaRef} alt={item.title || "照片"} />
        {item.caption && <figcaption className="mt-4 max-w-prose whitespace-pre-wrap leading-relaxed wrap-anywhere">{item.caption}</figcaption>}
      </figure>
    </section>
  );
}
