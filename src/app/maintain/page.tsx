import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { diagnosticsEnabled } from "@/lib/env";
import { maintainNavigation } from "@/lib/maintain-navigation";
import { exportAccess, readExportStatus } from "@/features/exports/access";
import { reviewScope } from "@/features/review/store";
import { ReviewInbox } from "./review/inbox";
import { readInboxQuery, type InboxSearch } from "./review/query";
import styles from "./review/workspace.module.css";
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
    path === "/maintain/review" || (diagnostics && path === "/maintain/intake") ||
    (flag.delivered && path === "/maintain/exports"),
  ) : [];

  return (
    <section className={`review-workspace ${styles.workspace}`}>
      <header className={styles.mast}>
        <h1>{scope.ready ? <><span className="sr-only">维护后台 · </span>内容工作台</> : "维护后台"}</h1>
        <div className="flex items-center gap-4">
          {!sample && <Link className="underline" href="/maintain/notes">访客留字</Link>}
          <form action="/maintain/logout" method="post"><Button type="submit">退出登录</Button></form>
        </div>
      </header>
      {snapshot && <details className={styles.utilities}><summary>离线快照</summary><section className="space-y-3" aria-labelledby="exports-heading">
        <h2 id="exports-heading" className="font-heading text-xl font-semibold">离线快照</h2>
        {"unavailable" in snapshot ? <p role="status">离线快照暂不可用。</p> : <ExportControls {...snapshot} />}
      </section></details>}
      <ReviewInbox scope={scope} query={query} status={typeof search.status === "string" ? search.status : undefined} />
      {links.length > 0 && (
        <nav className={styles.sampleLinks} aria-label="测试样本工具">
          <span>样本工具</span>{links.map(({ name, path }) => <Link key={path} href={path}>{name}</Link>)}
        </nav>
      )}
      {sample && diagnostics && <p><Link className="underline" href="/debug/samples">查看样本</Link></p>}
    </section>
  );
}
