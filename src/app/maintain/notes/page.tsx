import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { listAllNotes } from "@/features/public/story/notes";
import { readStoryData } from "@/features/public/story/data";
import { requireMaintainer } from "@/lib/supabase/server";
import { removeNote } from "./actions";

const when = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export default async function NotesPage() {
  if (!(await requireMaintainer())) redirect("/maintain/login");
  const [notes, story] = await Promise.all([listAllNotes().catch(() => null), readStoryData()]);
  if (!notes) notFound();

  // A note is filed under the lead photo of a chapter, the cover photo, or a photo's album page. Say where that is.
  const places = new Map<string, string>(story.chapters.flatMap((chapter) => {
    const lead = chapter.photos[0];
    return lead ? [[`s:${lead.key}`, `${chapter.dateLabel ?? ""} ${chapter.label}`.trim()] as const] : [];
  }));
  if (story.cover) places.set(`c:${story.cover.key}`, "封面");
  for (const photo of story.album) {
    places.set(`a:${photo.key}`, `相册 · ${`${photo.dateLabel ?? ""} ${photo.title ?? ""}`.trim() || "照片"}`);
  }

  return <section className="space-y-4 py-6">
    <p><Link className="underline" href="/maintain">返回维护后台</Link></p>
    <h1 className="font-heading text-3xl font-semibold">访客留字</h1>
    <p className="text-sm text-muted-foreground">共 {notes.length} 条，最新的在前。删除后，所有人再打开页面都不会看到。</p>
    {notes.length === 0 ? <p role="status">还没有人留字。</p> : <ul className="divide-y">
      {notes.map((note) => <li key={note.id} className="flex items-start justify-between gap-4 py-3">
        <div className="min-w-0 space-y-1">
          <p className="break-words whitespace-pre-wrap">{note.text}</p>
          <p className="text-xs text-muted-foreground">
            {places.get(note.page) ?? "照片已不在 Story 中"} · {when.format(new Date(note.createdAt))}
          </p>
        </div>
        <form action={removeNote}>
          <input type="hidden" name="id" value={note.id} />
          <Button type="submit" variant="secondary">删除</Button>
        </form>
      </li>)}
    </ul>}
  </section>;
}
