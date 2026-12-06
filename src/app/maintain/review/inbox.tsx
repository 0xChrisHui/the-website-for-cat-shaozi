import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table } from "@/components/ui/table";
import { createPublicSampleTicket, sampleSecret } from "@/features/foundation/samples";
import { readRealPreparation } from "@/features/review/mail-preparation";
import { bindInboxItem, draftToken, inboxMetadata, inboxPlan } from "@/features/review/inbox-policy";
import { canPublish, inboxPageSize, inboxStates, readInboxSubmissions, readReviewItems, type ReviewScope } from "@/features/review/store";
import { sampleDisplayKey } from "@/features/public/media-key";
import { withWebsiteDb } from "@/lib/supabase/database";
import { confirmInbox, prepareSample, retryInbox, saveInbox, withdrawInbox } from "./actions";
import { InboxButton, InboxDialog, InboxPreview, RefreshInbox } from "./inbox-controls";
import { inboxHref, legacyReviewHref, type InboxQuery } from "./query";

const receivedTime = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai",
});
const stateLabels = { all: "全部", pending: "待审核", approved: "已通过", withdrawn: "已撤下" };
const messages: Record<string, string> = {
  saved: "已保存待审。请重新打开投稿核对。",
  confirmed: "已确认审核。可在「已通过」查看完成的投稿。",
  conflict: "操作未保存。请核对当前版本、投稿状态和预览后重试。",
  blocked: "暂不能审核通过。请先处理投稿中的原件或预览问题。",
  preparing: "已请求重试，处理完成后可重新审核。",
  withdrawn: "投稿已撤下。",
};

export async function ReviewInbox({ scope, status, query }: { scope: ReviewScope; status?: string; query: InboxQuery }) {
  if (!scope.ready) return scope.sample ? null : <p role="status">审核数据库暂不可用。</p>;
  const { entries, more } = await withWebsiteDb(async (db) => {
    const rows = await readInboxSubmissions(db, scope, query.state, query.page, query.entry);
    const entries = [];
    for (const row of rows.slice(0, inboxPageSize)) {
      const items = await readReviewItems(db, row.id);
      const setup = await readRealPreparation(db, row.id, row.received_at);
      entries.push({ row, items, setup });
    }
    return { entries, more: rows.length > inboxPageSize };
  });
  const active = entries.some(({ setup, items }) => setup.active || items.some((item) => {
    const status = setup.job(item.id, item.version_id)?.status;
    return status === "queued" || status === "running";
  }));
  const notice = status && Object.hasOwn(messages, status) ? messages[status] : null;
  const secret = scope.sample && sampleSecret();
  const ticket = scope.sample && secret && createPublicSampleTicket(scope.sample, secret);

  function content({ row, items, setup }: (typeof entries)[number]) {
    const live = items.filter((item) => !item.withdrawn_at);
    const metadata = (item: (typeof items)[number]) => inboxMetadata(item, setup.metadata(item.position), setup.found);
    const bindings = live.map((item) => bindInboxItem(item, metadata(item)));
    const diaryTarget = live.some((item) => item.kind === "diary") ? undefined :
      live.find((item) => item.kind === "photo" && !item.approval && !item.historical_approval)?.id;
    const photoCount = Math.max(setup.photoCount, items.filter(({ kind }) => kind === "photo").length);
    const blocked = setup.active || setup.status === "needs_attention" || setup.missingPhotos(items);
    const canPreview = (item: (typeof items)[number]) =>
      item.kind === "photo" && !item.withdrawn_at && item.exclusion === "none" && !metadata(item).restrictions.uncertain &&
      (scope.sample ? item.processed_media_ref === sampleDisplayKey : setup.displayReady(item));
    const displayUrl = (item: (typeof items)[number]) => "/maintain/review/" + row.id + "/display?" +
      new URLSearchParams({ item: item.id, version: item.version_id });
    const firstPreview = items.find(canPreview);
    const thumbnail = firstPreview && <InboxPreview key={setup.job(firstPreview.id, firstPreview.version_id)?.updated_at ?? firstPreview.version_id}
      src={displayUrl(firstPreview)} number={setup.photoNumber(firstPreview.position) ?? items.filter((item) =>
        item.kind === "photo" && item.position <= firstPreview.position).length} />;
    const retryIntake = setup.failedIntakeId && !items.some((item) => item.withdrawn_at);
    const title = items.find((item) => item.title)?.title || photoCount + " 张照片";
    const timestamp = <time dateTime={row.received_at.toISOString()}>{receivedTime.format(row.received_at)}</time>;

    function itemDetails(item: (typeof items)[number]) {
      const photo = item.kind === "photo";
      const number = setup.photoNumber(item.position) ?? items.filter((other) =>
        other.kind === "photo" && other.position <= item.position).length;
      const hints = metadata(item);
      const { restrictions } = hints;
      const rights = inboxPlan(item, hints);
      const job = setup.job(item.id, item.version_id);
      const waiting = job?.status === "queued" || job?.status === "running";
      const ready = scope.sample ? item.processed_media_ref === sampleDisplayKey : setup.displayReady(item);

      const draft = !item.withdrawn_at && !item.approval && !item.historical_approval;
      const localDate = item.local_date;
      const label = photo ? "照片 " + number : "日记";
      return <li key={item.id} className="min-w-0 space-y-2 rounded-md border p-3">
        <h3 className="font-medium">{label}{item.title && " · " + item.title}</h3>
        {localDate && <p>条目日期 <time dateTime={localDate}>{localDate}</time></p>}
        {draft && hints.date && hints.date !== localDate && <p>收件日期提示 {hints.date}</p>}
        {item.withdrawn_at ? <p>已撤下</p> : item.approval ? <p>
          {item.approval.published && canPublish(item, Boolean(scope.sample)) ? "已发布" : "已审核 · 私有"}
          {item.approval.source === "automatic" && " · 自动批准"}
        </p> : item.historical_approval ? <p>有历史审核记录</p> : null}
        {item.exclusion === "explicit" && <p>私有 · 保留已有排除记录</p>}
        {(restrictions.uncertain || item.exclusion === "ambiguous") && <p>邮件限制或照片范围不明确，需核对。</p>}
        {restrictions.site && <p>邮件限制：不公开</p>}
        {restrictions.zip && <p>邮件限制：不纳入私有 ZIP</p>}
        {restrictions.chain && <p>邮件限制：不上链</p>}
        {restrictions.nft && !restrictions.chain && <p>邮件限制：不铸造 NFT</p>}
        {canPreview(item) && <InboxPreview key={job?.updated_at ?? item.version_id} number={number} src={displayUrl(item)} />}
        {photo && draft && rights && item.exclusion === "none" && !scope.sample && !setup.active && !retryIntake &&
          (waiting ? <p>正在准备私有预览…</p> : <form action={retryInbox.bind(null, query, row.id, {
            itemId: item.id, versionId: item.version_id,
          })}>
            {!ready && <p>{job?.reason || "私有预览待准备。"}</p>}
            <InboxButton label={ready || job ? "重试准备私有预览" : "准备私有预览"} pendingLabel="正在请求…" />
          </form>)}
        {!draft && item.caption && <p className="whitespace-pre-wrap wrap-anywhere">{item.caption}</p>}
        {!photo && item.diary_text && <p className="whitespace-pre-wrap wrap-anywhere">{item.diary_text}</p>}
        {draft && <form key={item.draft_version} className="grid gap-3" action={saveInbox.bind(null, query, row.id, [
          item.id, item.version_id, item.draft_version, draftToken(item),
        ])}>
          <label className="grid gap-1">{label + " 日期"} <Input type="date" name="date" defaultValue={localDate ?? ""} /></label>
          <label className="grid gap-1">{label + " 标题"} <Input name="title" defaultValue={item.title ?? ""} maxLength={200} /></label>
          <label className="grid gap-1">{label + " 图注"} <textarea name="caption" rows={2} defaultValue={item.caption ?? ""}
            className="w-full rounded-md border bg-background p-2" maxLength={4000} /></label>
          {(!photo || item.id === diaryTarget) && <label className="grid gap-1">日记正文 <textarea name="diary" rows={5} defaultValue={item.diary_text ?? ""}
            className="w-full rounded-md border bg-background p-2" maxLength={64000} /></label>}
          {photo && item.id === diaryTarget && <p className="text-sm">补写的日记仅在后台可见。</p>}
          <InboxButton label="保存待审" pendingLabel="正在保存…" />
        </form>}
      </li>;
    }

    const confirm = row.state === "pending" && <form action={confirmInbox.bind(null, query, row.id, bindings)}>
      <InboxButton label="审核通过" pendingLabel="正在批准…" />
    </form>;
    const actions = <div className="space-y-2">
      {blocked && <p>{setup.active ? "正在接收原件并准备私有预览…" : setup.reason || "部分原件或预览准备失败。"}</p>}
      {retryIntake && <form action={retryInbox.bind(null, query, row.id, undefined)}>
        <InboxButton label="重试接收并准备预览" pendingLabel="正在请求…" />
        <p className="mt-1 text-sm">如仍无法读取原件，请重新提供可用附件。</p>
      </form>}
      {live.some((item) => item.exclusion === "ambiguous" || metadata(item).restrictions.uncertain) &&
        <p>部分条目的用途需核对。</p>}
      <InboxDialog title={title} closeOnApproval={status === "confirmed"}>
        {notice && <p role="status">{notice}</p>}
        {row.original_text && <section aria-label="投稿原文" className="space-y-2">
          <h3 className="font-medium">投稿原文</h3>
          <p className="whitespace-pre-wrap wrap-anywhere">{row.original_text}</p>
        </section>}
        {items.length > 0 ? <ul className="space-y-3">{items.map(itemDetails)}</ul> : <p>暂无可核对的条目。</p>}
        {confirm}
      </InboxDialog>
      {confirm}
      {live.some((item) => item.approval) && <form action={withdrawInbox.bind(null, query, row.id)}>
        <InboxButton label={scope.sample ? "撤下" : "撤下投稿"} pendingLabel="正在撤下…" />
      </form>}
      {ticket && live.some((item) => item.approval?.published && canPublish(item, true)) &&
        <p><Link className="underline" prefetch={false} href={"/api/debug/samples/public?" + new URLSearchParams({ ticket })}>
          打开公开样本
        </Link></p>}
      {scope.sample && row.state === "pending" && <Link className="text-sm underline" href={legacyReviewHref(row.id)}>待审核 · 样本详情</Link>}
    </div>;
    return { id: "submission-" + row.id, title, timestamp, thumbnail, state: stateLabels[row.state], actions };
  }

  const rows = entries.map(content);
  return <section className="group space-y-4" aria-labelledby="inbox-heading">
    {active && <RefreshInbox />}
    <h2 id="inbox-heading" className="sr-only">投稿列表</h2>
    <nav aria-label="投稿状态" className="flex flex-wrap gap-3">
      <form action="/maintain" method="get" className="flex flex-wrap gap-3">
        <input type="hidden" name="view" value={query.view} />
        <input type="hidden" name="inboxPage" value="1" />
        {inboxStates.map((state) => <button key={state} type="submit" name="state" value={state}
          className={state === query.state && !query.entry ? "min-h-10 rounded border px-3 font-semibold" : "min-h-10 rounded border px-3"}
          aria-current={state === query.state && !query.entry ? "page" : undefined}>{stateLabels[state]}</button>)}
      </form>
    </nav>
    <nav aria-label="投稿视图" className="flex gap-3">
      <Link aria-current={query.view === "album" ? "page" : undefined} className={query.view === "album" ? "font-semibold underline" : "underline"}
        href={inboxHref({ ...query, view: "album" })}>画册</Link>
      <Link aria-current={query.view === "table" ? "page" : undefined} className={query.view === "table" ? "font-semibold underline" : "underline"}
        href={inboxHref({ ...query, view: "table" })}>表格</Link>
    </nav>
    {notice && <p className="group-has-[dialog[open]]:hidden" role="status">{notice}</p>}
    {rows.length === 0 ? <p>{query.entry ? "暂无可查看的投稿。" : query.state === "all" ? "暂无投稿。" : "暂无" + stateLabels[query.state] + "投稿。"}</p>
      : query.view === "table" ? <div className="overflow-auto">
        <Table>
          <thead><tr><th scope="col">投稿</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead>
          <tbody>{rows.map((entry) => <tr key={entry.id} id={entry.id} className="border-t align-top">
            <th scope="row" className="py-3 pr-3 wrap-anywhere"><div className="w-16">{entry.thumbnail}</div>{entry.title}<div className="font-normal">{entry.timestamp}</div></th>
            <td className="py-3 pr-3">{entry.state}</td><td className="py-3">{entry.actions}</td>
          </tr>)}</tbody>
        </Table>
      </div> : <ul className="grid gap-3 sm:grid-cols-2">{rows.map((entry) =>
        <li key={entry.id} id={entry.id} className="min-w-0 space-y-2 rounded-lg border p-4 wrap-anywhere">
          {entry.thumbnail}
          <h3 className="font-semibold">{entry.title}</h3>
          <p className="text-sm">{entry.timestamp} · {entry.state}</p>
          {entry.actions}
        </li>)}</ul>}
    {scope.sample && !rows.length && query.state === "all" && !query.entry && <form action={prepareSample}>
      <Button type="submit">准备审核样本</Button>
    </form>}
    {!query.entry && (query.page > 1 || more) && <nav aria-label="投稿分页" className="flex gap-4">
      {query.page > 1 && <Link className="underline" href={inboxHref({ ...query, page: query.page - 1 })}>较新投稿</Link>}
      {more && <Link className="underline" href={inboxHref({ ...query, page: query.page + 1 })}>较早投稿</Link>}
    </nav>}
  </section>;
}
