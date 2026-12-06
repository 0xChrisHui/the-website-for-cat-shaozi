"use client";

import Link from "next/link";
import { Toolbar } from "radix-ui";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { inboxHref, type InboxQuery } from "./query";
import styles from "./workspace.module.css";

type Result = { text: string; error?: boolean };
const WorkspaceContext = createContext<{
  report: (result: Result) => void; mark: (id: string, dirty: boolean) => void;
} | null>(null);

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("RowEditor requires a Workspace");
  return workspace;
}

export function Workspace({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<Result>();
  const dirty = useRef(new Set<string>());
  function mark(id: string, changed: boolean) {
    if (changed) dirty.current.add(id);
    else dirty.current.delete(id);
  }
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current.size) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  function preventLoss(event: { preventDefault(): void; stopPropagation(): void }) {
    if (!dirty.current.size) return;
    event.preventDefault();
    event.stopPropagation();
    setMessage({ text: "还有未保存的改动。请先保存或还原正在编辑的行。", error: true });
  }
  return <WorkspaceContext.Provider value={{ report: setMessage, mark }}>
    <div onClickCapture={(event) => {
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
      if (link && !link.getAttribute("href")?.startsWith("#") && !event.ctrlKey && !event.metaKey) preventLoss(event);
    }} onSubmitCapture={(event) => {
      if (!(event.target as HTMLFormElement).hasAttribute("data-row-editor")) preventLoss(event);
    }}>
      {message && <p className={styles.feedback} role={message.error ? "alert" : "status"}>{message.text}</p>}
      {children}
    </div>
  </WorkspaceContext.Provider>;
}

const states = { all: "全部", pending: "待审核", approved: "已通过" } as const;
export function ViewToolbar({ query }: { query: InboxQuery }) {
  return <Toolbar.Root aria-label="筛选与视图" className={styles.toolbar}>
    <form action="/maintain" method="get" aria-label="投稿状态">
      <input type="hidden" name="view" value={query.view} />
      {Object.entries(states).map(([value, label]) => <Toolbar.Button asChild key={value}>
        <button type="submit" name="state" value={value}
          aria-current={query.state === value && !query.entry ? "page" : undefined}>{label}</button>
      </Toolbar.Button>)}
    </form>
    <div className={styles.views}>
      {(["table", "album", "date"] as const).map((view) => <Toolbar.Link asChild key={view}>
        <Link href={inboxHref({ ...query, view })} aria-current={view === query.view ? "page" : undefined}>
          {view === "date" ? "日期" : view === "album" ? "画册" : "表格"}
        </Link>
      </Toolbar.Link>)}
    </div>
  </Toolbar.Root>;
}
