"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";

export function InboxButton({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return <Button type="submit" disabled={pending} aria-busy={pending}>{pending ? pendingLabel : label}</Button>;
}

export function RefreshInbox() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}

export function InboxPreview({ src, number }: { src: string; number: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p role="status">预览暂不可用，可以重试准备。</p>;
  return <Image unoptimized width={320} height={240} alt={"照片 " + number + " 私有预览"}
    className="h-auto w-full max-w-xs rounded" src={src} onError={() => setFailed(true)} />;
}

export function InboxDialog({ title, children, closeOnApproval }: {
  title: string; children: React.ReactNode; closeOnApproval: boolean;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (closeOnApproval) dialog.current?.close();
  }, [closeOnApproval]);
  // The HTML command opens the record before hydration. Older browsers use showModal().
  const openCommand = { command: "show-modal", commandfor: id };
  return <>
    <Button type="button" aria-haspopup="dialog" {...openCommand} onClick={(event) => {
      if (!("commandForElement" in event.currentTarget)) dialog.current?.showModal();
    }}>打开记录</Button>
    <dialog ref={dialog} id={id} aria-labelledby={id + "-title"} aria-describedby={id + "-description"} closedby="any"
      className="m-auto max-h-11/12 w-11/12 max-w-xl space-y-4 overflow-auto rounded-lg border bg-background
        p-4 text-foreground shadow-lg backdrop:bg-foreground/50 sm:max-h-5/6">
      <header className="flex items-start justify-between gap-2">
        <h2 id={id + "-title"} className="min-w-0 text-lg font-semibold wrap-anywhere">{title}</h2>
        <form method="dialog"><Button type="submit">关闭</Button></form>
      </header>
      <p id={id + "-description"} className="sr-only">查看当前投稿及可用的编辑操作。</p>
      {children}
    </dialog>
  </>;
}
