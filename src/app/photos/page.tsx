import Link from "next/link";
import { connection } from "next/server";
import { PublicPhoto } from "@/features/public/photo";
import { readPublishedView } from "@/features/public/timeline";
import "@/features/public/memorial.css";

export default async function PhotosPage() {
  await connection();
  const gallery = await readPublishedView(undefined, true).catch(() => null);
  return (
    <section className="public-page pb-12">
      <header className="public-intro">
        <h1 className="public-title">照片</h1>
        <Link href="/timeline" className="public-text-link">时间线</Link>
      </header>
      {gallery?.items.length ? (
        <ul className="photo-gallery">
          {gallery.items.map((item) => item.publicMediaRef && (
            <li key={item.itemId} className="min-w-0 wrap-anywhere">
              <Link href={`/photos/${item.itemId}`} aria-label={item.title || "查看照片"} className="group block">
                <figure>
                  <PublicPhoto key={item.currentVersionId} src={item.publicMediaRef} alt={item.title || "照片"} />
                  {(item.title || item.localDate || item.caption) && (
                    <figcaption className="mt-3 space-y-1">
                      {item.localDate && <time className="text-sm tabular-nums text-muted-foreground" dateTime={item.localDate}>{item.localDate}</time>}
                      {item.title && <p className="font-medium group-hover:underline">{item.title}</p>}
                      {item.caption && <p className="whitespace-pre-wrap text-muted-foreground">{item.caption}</p>}
                    </figcaption>
                  )}
                </figure>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="public-empty" role="status">{gallery ? "暂无公开照片。" : "照片暂时无法加载，请稍后刷新。"}</p>
      )}
    </section>
  );
}
