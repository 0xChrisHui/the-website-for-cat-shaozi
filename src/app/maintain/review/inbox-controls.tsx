"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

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

const subscribeToHydration = () => () => {};

export function InboxDialog({ title, children }: { title: string; children: React.ReactNode }) {
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  return <Dialog.Root>
    <Dialog.Trigger asChild><Button type="button" disabled={!hydrated}>打开记录</Button></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay asChild><div className="fixed inset-0 z-40 bg-foreground/50" /></Dialog.Overlay>
      <Dialog.Content asChild>
        <div className="fixed inset-0 z-50 m-auto h-fit max-h-11/12 w-11/12 max-w-xl
          space-y-4 overflow-auto rounded-lg border bg-background p-4 shadow-lg sm:max-h-5/6">
          <header className="flex items-start justify-between gap-2">
            <Dialog.Title asChild><h2 className="min-w-0 text-lg font-semibold wrap-anywhere">{title}</h2></Dialog.Title>
            <Dialog.Close asChild><Button type="button">关闭</Button></Dialog.Close>
          </header>
          <Dialog.Description asChild><p className="sr-only">查看当前投稿及可用的编辑操作。</p></Dialog.Description>
          {children}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
