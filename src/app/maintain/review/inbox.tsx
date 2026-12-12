import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { ContentRecord } from "./row-editor";
import { ContentViews } from "./content-views";
import { readAutoApproval } from "@/features/review/auto-settings";
import { ViewToolbar, Workspace } from "./workspace-controls";
import styles from "./workspace.module.css";
import { createPublicSampleTicket, sampleSecret } from "@/features/foundation/samples";
import { readRealPreparation } from "@/features/review/mail-preparation";
import { bindInboxItem, draftToken, inboxMetadata, inboxPlan } from "@/features/review/inbox-policy";
import { canPublish, inboxPageSize, readInboxSubmissions, readReviewItems, type ReviewScope } from "@/features/review/store";
import { sampleDisplayKey } from "@/features/public/media-key";
import { withWebsiteDb } from "@/lib/supabase/database";
import { readShaoziLaunch } from "@/lib/shaozi-submissions";
import { setAutoApproval, prepareSample, retryInbox, withdrawInbox } from "./actions";
import { InboxButton, InboxPreview, RefreshInbox } from "./inbox-controls";
import { inboxHref, legacyReviewHref, type InboxQuery } from "./query";

const receivedTime = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai",
});
const stateLabels = { all: "全部", pending: "待审核", approved: "已通过", withdrawn: "已撤下" };
const messages: Record<string, string> = {
  saved: "已保存待审。", revised: "已保存修订，等待审核。",
  confirmed: "已确认审核。可在「已通过」查看完成的投稿。",
  conflict: "操作未保存。请核对当前版本、投稿状态和预览后重试。",
  blocked: "暂不能审核通过。请先处理投稿中的原件或预览问题。",
  preparing: "已请求重试，处理完成后可重新审核。",
  withdrawn: "投稿已撤下。",
  "auto-started": "已开启自动审批，正在处理历史待审与后续来稿。",
  "auto-stopped": "已关闭自动审批。",
};

export async function ReviewInbox({ scope, status, query }: { scope: ReviewScope; status?: string; query: InboxQuery }) {
  if (!scope.ready) return scope.sample ? null : <p role="status">审核数据库暂不可用。</p>;
  const launch = scope.sample ? undefined : readShaoziLaunch();
  const { entries, more, automatic } = await withWebsiteDb(async (db) => {
    const rows = await readInboxSubmissions(db, scope, query.state, query.page, query.entry);
    const entries = [];
    for (const row of rows.slice(0, inboxPageSize)) {
      const items = await readReviewItems(db, row.id);
      const setup = await readRealPreparation(db, row.id, row.received_at);
      const story = launch && (launch.firstSubmissions.includes(row.id) || row.received_at > new Date(launch.receivedAfter))
        ? await db.query<{ version_id: string; ready: boolean; attempts: number; has_motion: boolean }>(
          "select version_id, ready, attempts, motion is not null as has_motion from shaozi_story_photos where version_id=any($1::uuid[])",
          [items.filter((item) => item.kind === "photo").map((item) => item.version_id)],
        ) : undefined;
      entries.push({ row, items, setup, story: story && new Map(story.rows.map((entry) => [entry.version_id, entry])) });
    }
    return { entries, more: rows.length > inboxPageSize, automatic: !scope.sample && await readAutoApproval(db) };
  });
  const active = entries.some(({ setup, items }) => setup.active || items.some((item) => {
    const status = setup.job(item.id, item.version_id)?.status;
    return status === "queued" || status === "running";
  }));
  const notice = status && Object.hasOwn(messages, status) ? messages[status] : null;
  const secret = scope.sample && sampleSecret();
  const ticket = scope.sample && secret && createPublicSampleTicket(scope.sample, secret);

  function content({ row, items, setup, story }: (typeof entries)[number]) {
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
    const retryIntake = setup.failedIntakeId && !items.some((item) => item.withdrawn_at);
    const title = items.find((item) => item.title)?.title || photoCount + " 张照片";
    const timestamp = <time dateTime={row.received_at.toISOString()}>{receivedTime.format(row.received_at)}</time>;

    const detailId = "submission-" + row.id;
    const badge = <span className={styles.badge} data-state={row.state}>{stateLabels[row.state]}</span>;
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
      const storyStatus = story?.get(item.version_id);
      const label = photo ? "照片 " + number : "日记";
      return <li key={item.id} className="min-w-0 space-y-2 rounded-md border p-3">
        <h3 className="font-medium">{label}{item.title && " · " + item.title}</h3>
        {localDate && <p>条目日期 <time dateTime={localDate}>{localDate}</time></p>}
        {story && photo && canPublish(item, false) && (
          <p>Story · {item.approved_replacement_id ? "原照" : storyStatus?.ready
            ? (storyStatus.has_motion ? "动效已就绪" : "原照已就绪")
            : storyStatus && storyStatus.attempts >= 3 ? "制作失败" : "处理中"}</p>
        )}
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
        {photo && item.id === diaryTarget && <p className="text-sm">补写的日记仅在后台可见。</p>}
      </li>;
    }

    const actions = <div className="space-y-2">
      {blocked && <p>{setup.active ? "正在接收原件并准备私有预览…" : setup.reason || "部分原件或预览准备失败。"}</p>}
      {retryIntake && <form action={retryInbox.bind(null, query, row.id, undefined)}>
        <InboxButton label="重试接收并准备预览" pendingLabel="正在请求…" />
        <p className="mt-1 text-sm">如仍无法读取原件，请重新提供可用附件。</p>
      </form>}
      {live.some((item) => item.exclusion === "ambiguous" || metadata(item).restrictions.uncertain) &&
        <p>部分条目的用途需核对。</p>}
      {live.some((item) => item.approval) && <form action={withdrawInbox.bind(null, query, row.id)}>
        <InboxButton label={scope.sample ? "撤下" : "撤下投稿"} pendingLabel="正在撤下…" />
      </form>}
      {ticket && live.some((item) => item.approval?.published && canPublish(item, true)) &&
        <p><Link className="underline" prefetch={false} href={"/api/debug/samples/public?" + new URLSearchParams({ ticket })}>
          打开公开样本
        </Link></p>}
      {scope.sample && row.state === "pending" && <Link className="text-sm underline" href={legacyReviewHref(row.id)}>待审核 · 样本详情</Link>}
    </div>;
    const record: ContentRecord = { id: row.id, title, received: row.received_at.toISOString(), state: row.state,
      contentDate: items.find((item) => item.local_date)?.local_date ?? null, bindings, items: items.map((item, index) => {
        const photo = item.kind === "photo";
        const number = setup.photoNumber(item.position) ?? items.slice(0, index + 1).filter((other) => other.kind === "photo").length;
        const copy = item.pending_revision ?? item;
        const replacement = item.pending_replacement_id ?? item.approved_replacement_id;
        const editable = !item.withdrawn_at && Boolean(item.approval || !item.historical_approval);
        const replaceable = photo && editable && item.exclusion === "none" && !metadata(item).restrictions.uncertain;
        return { id: item.id, version: item.version_id, token: draftToken(item), photo, number,
          label: photo ? "照片 " + number : "日记", date: copy.local_date ?? "", title: copy.title ?? "",
          caption: copy.caption ?? "", tags: (copy.tags ?? []).join("，"), tagValues: copy.tags ?? [], diary: copy.diary_text ?? "",
          hasDiary: !photo || item.id === diaryTarget, editable, replaceable,
          preview: replaceable && replacement ? "/maintain/review/" + row.id + "/replacement?" +
            new URLSearchParams({ item: item.id, version: item.version_id, id: replacement }) : canPreview(item) ? displayUrl(item) : null };
      }) };
    const detail = <article id={detailId} key={row.id} className={styles.detail} aria-labelledby={detailId + "-title"}>
      <header><div><h3 id={detailId + "-title"}>{title}</h3><p>收件于 {timestamp}</p></div>{badge}</header>
      {row.original_text && <section aria-label="投稿原文" className={styles.original}>
        <h4>投稿原文</h4><p className="whitespace-pre-wrap wrap-anywhere">{row.original_text}</p>
      </section>}
      {items.length > 0 ? <ul className={styles.attachments}>{items.map(itemDetails)}</ul> : <p>暂无可核对的条目。</p>}
      {actions}
    </article>;
    return { record, detail };
  }

  const rows = entries.map(content);
  return <Workspace><section className={styles.inbox} aria-labelledby="inbox-heading">
    {active && <RefreshInbox />}
    <div className={styles.sectionHead}><h2 id="inbox-heading">投稿列表</h2>
      {rows.length > 0 && <a href="#record-details">查看投稿详情 ↓</a>}
    </div>
    <div className={styles.tools}><ViewToolbar query={query} />
      {scope.sample ? <span className={styles.sampleSwitch} title="请用维护者账号更改全站自动审批">
        自动审批 · 样本只读</span> : <form action={setAutoApproval.bind(null, query, !automatic)}>
        <button type="submit" role="switch" aria-label="自动审批" aria-checked={Boolean(automatic)}
          aria-describedby={!automatic && scope.sender ? "auto-review-scope" : undefined}
          disabled={!automatic && !scope.sender} className={styles.autoSwitch}>
          自动审批 · {automatic ? automatic.mode === "pending-history-v1" ? "开" : "仅新稿" : "关"}
        </button>
        {!automatic && scope.sender && <p id="auto-review-scope" className={styles.itemLabel}>开启后也会处理历史待审</p>}
      </form>}
    </div>
    {notice && <p className={styles.feedback} role="status">{notice}</p>}
    {rows.length === 0 ? <p className={styles.empty}>{query.entry ? "暂无可查看的投稿。" : query.state === "all" ? "暂无投稿。" : "暂无" + stateLabels[query.state] + "投稿。"}</p>
      : <ContentViews query={query} records={rows.map(({ record }) => record)} />}
    {scope.sample && !rows.length && query.state === "all" && !query.entry && <form action={prepareSample}>
      <Button type="submit">准备审核样本</Button>
    </form>}
    {!query.entry && (query.page > 1 || more) && <nav aria-label="投稿分页" className="flex gap-4">
      {query.page > 1 && <Link className="underline" href={inboxHref({ ...query, page: query.page - 1 })}>较新投稿</Link>}
      {more && <Link className="underline" href={inboxHref({ ...query, page: query.page + 1 })}>较早投稿</Link>}
    </nav>}
    {rows.length > 0 && <section id="record-details" className={styles.records} aria-label="投稿详情">
      <div className={styles.sectionHead}><h2>投稿详情</h2><a href="#inbox-heading">返回列表 ↑</a></div>
      {rows.map((entry) => entry.detail)}
    </section>}
  </section></Workspace>;
}
