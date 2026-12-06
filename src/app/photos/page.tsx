import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { readPublishedView } from "@/features/public/timeline";

export default async function PhotosPage() {
  await connection();
  const { items } = await readPublishedView(undefined, true);
  return <section className="space-y-5 py-6">
    <h1 className="font-heading text-3xl font-semibold">照片</h1>
    <Link href="/timeline" className="underline">时间线</Link>
    {items.length > 0 ? <ul className="grid gap-4 sm:grid-cols-2">
      {items.map((item) => item.publicMediaRef && <li key={item.itemId} className="min-w-0 overflow-hidden rounded-lg border">
        <Link href={"/photos/" + item.itemId} className="block">
          <Image unoptimized src={item.publicMediaRef} width={800} height={600} alt={item.title || "照片"}
            className="aspect-4/3 w-full object-cover" />
          {item.title && <p className="px-3 pt-2 font-semibold wrap-anywhere">{item.title}</p>}
        </Link>
        {(item.localDate || item.caption) && <div className="space-y-1 px-3 py-2 wrap-anywhere">
          {item.localDate && <time dateTime={item.localDate}>{item.localDate}</time>}
          {item.caption && <p>{item.caption}</p>}
        </div>}
      </li>)}
    </ul> : <p>暂无公开照片。</p>}
  </section>;
}
