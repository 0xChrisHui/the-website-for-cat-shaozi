import Link from "next/link";
import { connection } from "next/server";
import { PublicPhoto } from "@/features/public/photo";
import { readTimelineView } from "@/features/public/sample-content";
import { SamplePhoto } from "@/features/public/sample-photo";
import { readPublishedView } from "@/features/public/timeline";
import { diagnosticsEnabled } from "@/lib/env";
import "@/features/public/memorial.css";

export default async function Home() {
  await connection();
  const gallery = await readPublishedView(undefined, true).catch(() => null);
  const cover = gallery?.items.find((item) => item.publicMediaRef);
  const showSample = gallery && !cover && diagnosticsEnabled() &&
    (await readTimelineView().catch(() => null))?.kind === "sample";

  return (
    <section className="public-page pb-10">
      <header className="photo-home-intro">
        <h1 className="public-title">猫咪纪念站<span className="sr-only"> 首页</span></h1>
        <nav aria-label="纪念内容" className="flex flex-wrap items-center justify-center gap-5">
          <Link href="/photos" className="public-primary-link">
            照片 <span aria-hidden="true">→</span>
          </Link>
          <Link href="/timeline" className="public-text-link">时间线</Link>
        </nav>
      </header>
      {cover?.publicMediaRef ? (
        <Link href={`/photos/${cover.itemId}`} className="block" aria-label={cover.title || "查看封面照片"}>
          <PublicPhoto key={cover.currentVersionId} src={cover.publicMediaRef} alt={cover.title || "纪念站封面"} cover />
        </Link>
      ) : showSample ? (
        <figure>
          <SamplePhoto photo="nap" eager />
          <figcaption className="mt-2 text-sm text-muted-foreground">预览样片</figcaption>
        </figure>
      ) : (
        <p role="status" className={gallery ? "public-empty" : "photo-frame photo-frame-cover p-4 text-center"}>
          {gallery ? "暂无公开照片。" : "照片暂时无法显示"}
        </p>
      )}
    </section>
  );
}
