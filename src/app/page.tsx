import Link from "next/link";
import { connection } from "next/server";
import { PublicPhoto } from "@/features/public/photo";
import { readTimelineView } from "@/features/public/sample-content";
import { SamplePhoto } from "@/features/public/sample-photo";
import { readPublishedView } from "@/features/public/timeline";
import { readSiteEnv } from "@/lib/env";

export default async function Home() {
  await connection();
  const gallery = await readPublishedView(undefined, true).catch(() => null);
  const preferredCover = gallery && readSiteEnv().SITE_COVER_ITEM_ID;
  const selected = preferredCover && await readPublishedView(preferredCover, true).catch(() => null);
  const cover = selected && selected.items[0]?.publicMediaRef ? selected.items[0]
    : gallery?.items.find((item) => item.publicMediaRef);
  const showSample = gallery && !cover && (await readTimelineView().catch(() => null))?.kind === "sample";

  return (
    <section className="public-page pb-10">
      <div className="photo-home-intro text-center">
        <h1 className="public-title">猫咪纪念站<span className="sr-only"> 首页</span></h1>
        <Link href="/photos" className="inline-flex min-h-11 items-center rounded-full bg-primary px-6 py-2.5 font-medium text-primary-foreground">
          照片 <span aria-hidden="true" className="ml-2">→</span>
        </Link>
      </div>
      {showSample && (
        <figure>
          <SamplePhoto photo="nap" eager />
          <figcaption className="mt-2 text-sm text-muted-foreground">预览样片</figcaption>
        </figure>
      )}
      {!gallery && <p className="photo-frame photo-frame-cover p-4 text-center" role="status">照片暂时无法显示</p>}
      {cover?.publicMediaRef && (
        <Link href={`/photos/${cover.itemId}`} className="block" aria-label={cover.title || "查看封面照片"}>
          <PublicPhoto key={cover.currentVersionId} src={cover.publicMediaRef} alt={cover.title || "纪念站封面"} cover />
        </Link>
      )}
      <Link href="/timeline" className="mt-4 inline-flex min-h-11 items-center text-primary underline underline-offset-4">时间线</Link>
    </section>
  );
}
