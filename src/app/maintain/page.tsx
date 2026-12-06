import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { diagnosticsEnabled } from "@/lib/env";
import { maintainNavigation } from "@/lib/maintain-navigation";
import { exportAccess, readExportStatus } from "@/features/exports/access";
import { reviewScope } from "@/features/review/store";
import { ReviewInbox } from "./review/inbox";
import { readInboxQuery, type InboxSearch } from "./review/query";
import { ExportControls } from "./exports/controls";

export default async function MaintainPage({ searchParams }: { searchParams: Promise<InboxSearch> }) {
  const scope = await reviewScope();
  if (!scope) redirect("/maintain/login");

  const sample = scope.sample;
  const search = await searchParams;
  const query = readInboxQuery(search);
  const diagnostics = diagnosticsEnabled();
  const access = !sample && await exportAccess();
  const snapshot = access && await readExportStatus(null).catch(() => ({ unavailable: true as const }));
  const links = sample ? maintainNavigation.filter(({ flag, path }) =>
    flag.delivered || path === "/maintain/review" || (diagnostics && path === "/maintain/intake") ||
    path === "/maintain/exports",
  ) : [];

  return (
    <section className="space-y-6 py-6">
      <h1 className="font-heading text-3xl font-semibold">{scope.ready ? "维护后台 · 内容工作台" : "维护后台"}</h1>
      <ReviewInbox scope={scope} query={query} status={typeof search.status === "string" ? search.status : undefined} />
      {snapshot && <section className="space-y-3" aria-labelledby="exports-heading">
        <h2 id="exports-heading" className="font-heading text-xl font-semibold">离线快照</h2>
        {"unavailable" in snapshot ? <p role="status">离线快照暂不可用。</p> : <ExportControls {...snapshot} />}
      </section>}
      {links.length > 0 && (
        <nav aria-label="维护操作">
          <ul className="grid gap-3 sm:grid-cols-2">
            {links.map(({ name, path }) => (
              <li key={path}>
                <Link href={path} className="block rounded-lg border border-border p-4 font-semibold underline hover:bg-muted">
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {sample && diagnostics && <p><Link className="underline" href="/debug/samples">查看样本</Link></p>}
      <form action="/maintain/logout" method="post"><Button type="submit">退出登录</Button></form>
    </section>
  );
}
