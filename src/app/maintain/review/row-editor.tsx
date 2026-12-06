"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useSyncExternalStore, type FormEvent } from "react";
import { Input } from "@/components/ui/input";
import type { InboxBinding } from "@/features/review/inbox-policy";
import { applyRecord, submitRecord } from "./actions";
import { inboxHref, type InboxQuery } from "./query";
import { InboxPreview } from "./inbox-controls";
import { useWorkspace } from "./workspace-controls";
import styles from "./workspace.module.css";

export type FieldColumn = "photo" | "date" | "title" | "caption" | "tags" | "diary" | "state" | "actions";
export type ContentItem = {
  id: string; version: string; token: string; label: string; number: number; photo: boolean;
  date: string; title: string; caption: string; tags: string; tagValues: string[]; diary: string; hasDiary: boolean;
  editable: boolean; replaceable: boolean; preview: string | null;
};
export type ContentRecord = {
  id: string; title: string; received: string; contentDate: string | null; state: "pending" | "approved" | "withdrawn";
  bindings: InboxBinding[]; items: ContentItem[];
};

type Draft = Partial<Record<"date" | "title" | "caption" | "tags" | "diary" | "replacement", string>>;
const names: Record<FieldColumn, string> = { photo: "照片", date: "日期", title: "标题", caption: "图注", tags: "标签",
  diary: "日记正文", state: "审核状态", actions: "操作" };
const stateNames = { pending: "待审核", approved: "已通过", withdrawn: "已撤下" };

const subscribeHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function RecordEditor({ record, query, columns }: { record: ContentRecord; query: InboxQuery; columns: FieldColumn[] }) {
  const formId = useId();
  const router = useRouter();
  const { mark, report } = useWorkspace();
  const [edits, setEdits] = useState<Record<string, Draft>>({});
  const [base, setBase] = useState<ContentRecord>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const current = base ?? record;
  const hydrated = useSyncExternalStore(subscribeHydration, clientReady, serverReady);
  const [uploadError, setUploadError] = useState<string>();
  const table = query.view === "table";
  const editable = record.state !== "withdrawn";
  const dirty = Object.keys(edits).length > 0;
  const recordId = "submission-" + record.id;
  function edit(item: ContentItem, name: keyof Draft, value: string) {
    setBase((previous) => previous ?? record);
    setEdits((previous) => ({ ...previous, [item.id]: { ...previous[item.id], [name]: value } }));
    mark(formId, true);
    setFeedback("");
  }
  function clear() {
    setEdits({}); setBase(undefined); mark(formId, false);
  }

  function replacementPath(item: ContentItem) {
    return "/maintain/review/" + record.id + "/replacement?item=" + item.id + "&version=" + item.version;
  }
  async function replace(item: ContentItem, file: File) {
    setBusy(true);
    setUploadError(undefined);
    setFeedback("正在准备替换图片…");
    try {
      const response = await fetch(replacementPath(item) + "&token=" + item.token, { method: "POST", body: file });
      const result = await response.json();
      if (!response.ok || !result.id) throw new Error(result.message || "替换失败，请重新选择图片。");
      edit(item, "replacement", result.id);
      setFeedback("替换图已准备，可保存待审或直接审核通过。");
    } catch (error) {
      setUploadError(item.id);
      mark(formId, true);
      setFeedback(error instanceof Error ? error.message : "替换失败，请重试。");
    } finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || uploadError) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const approve = submitter?.value === "approve";
    const data = new FormData(event.currentTarget);
    // Include cells hidden by the current column selection.
    for (const [id, fields] of Object.entries(edits)) {
      for (const [name, value] of Object.entries(fields)) data.set(id + "/" + name, value);
    }
    setBusy(true);
    setFeedback(approve ? "正在审核并核对图片…" : "正在保存改动…");
    try {
      const result = await applyRecord(record.id, current.bindings, current.items, data, approve);
      if (!result.ok) { setFeedback(result.message); return; }
      clear();
      if (!approve && query.state === "approved") {
        setFeedback("");
        report({ text: result.message });
      } else {
        setFeedback(approve ? "" : result.message);
      }
      if (approve) router.replace(inboxHref(query, "confirmed"));
      else router.refresh();
    } catch {
      setFeedback("保存状态未知，请刷新核对后重试。");
    } finally { setBusy(false); }
  }

  function fields(column: "date" | "title" | "caption" | "tags" | "diary") {
    return current.items.filter((item) => column !== "diary" || item.hasDiary).map((item) => {
      const label = column === "diary" ? "日记正文" : item.label + " " + names[column];
      const value = edits[item.id]?.[column] ?? item[column];
      const attrs = { name: item.id + "/" + column, form: formId, "aria-label": label, value,
        disabled: busy, readOnly: !hydrated || !item.editable };
      return <label key={item.id} className={styles.field}>
        <span className={current.items.length === 1 && table ? "sr-only" : styles.itemLabel}>{item.label}{table ? "" : " · " + names[column]}</span>
        {column === "caption" || column === "diary"
          ? <textarea {...attrs} rows={column === "diary" ? 3 : 2} maxLength={column === "diary" ? 64000 : 4000}
              onChange={(event) => edit(item, column, event.target.value)} />
          : <Input {...attrs} type={column === "date" ? "date" : "text"} maxLength={column === "title" ? 200 : undefined}
              placeholder={column === "tags" ? "逗号分隔" : undefined} onChange={(event) => edit(item, column, event.target.value)} />}
      </label>;
    });
  }

  function cell(column: FieldColumn) {
    switch (column) {
      case "state": return <span className={styles.badge} data-state={record.state}>{stateNames[record.state]}</span>;
      case "photo": return <div className={styles.rowHead}>
        {record.items.filter((item) => item.photo).map((item) => {
          const staged = edits[item.id]?.replacement;
          const preview = staged ? replacementPath(item) + "&id=" + staged : item.preview;
          return <div key={item.id}>
            {preview && <InboxPreview src={preview} number={item.number} />}
            {item.replaceable && hydrated && <label className={styles.filePicker}>{item.label} · 替换
              <input type="file" aria-label={item.label + " 替换图片"} accept="image/jpeg,image/png,image/webp" disabled={busy}
                onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void replace(item, file); }} />
            </label>}
            {item.replaceable && !hydrated && <small>正在加载编辑控件…</small>}
            {uploadError === item.id && <button type="button" onClick={() => {
              setUploadError(undefined); mark(formId, dirty); setFeedback("");
            }}>取消本次替换</button>}
          </div>;
        })}
        <a href={"#" + recordId}>投稿详情</a>
      </div>;
      case "actions": return <form id={formId} data-row-editor="" aria-busy={busy} className={styles.save} onSubmit={submit}
        action={submitRecord.bind(null, query, record.id, current.bindings, current.items)}>
        {record.state === "approved" && <input type="hidden" name="revision" value="1" />}
        {editable && <>
          {(record.state !== "approved" || dirty) && <button name="intent" value="approve" type="submit" disabled={busy || Boolean(uploadError)}>审核通过</button>}
          <button name="intent" value="save" type="submit" disabled={!hydrated || busy || Boolean(uploadError)}>{record.state === "approved" ? "保存修订" : "保存待审"}</button>
        </>}
        {dirty && <button type="button" disabled={busy} onClick={() => { clear(); setFeedback(""); }}>还原本行</button>}
        {feedback && <span role="status">{feedback}</span>}
      </form>;
      default: return fields(column);
    }
  }
  if (table) return <tr aria-label={record.title}>{columns.map((column) => column === "photo"
    ? <th scope="row" key={column}>{cell(column)}</th> : <td key={column}>{cell(column)}</td>)}</tr>;
  return <article className={styles.recordCard}>
    <header><h3>{record.title}</h3>{cell("state")}</header>
    {cell("photo")}
    <div className={styles.editorFields}>{(["date","title","caption","tags","diary"] as const).map((column) =>
      <div key={column}>{cell(column)}</div>)}</div>{cell("actions")}
  </article>;
}
