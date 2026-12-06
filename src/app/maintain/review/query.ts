import { z } from "zod";
import type { InboxState } from "@/features/review/store";

export type InboxSearch = Record<string, string | string[] | undefined>;
export type InboxQuery = { state: InboxState; view: "album" | "table" | "date"; page: number; entry?: string };

export function readInboxQuery(search: InboxSearch): InboxQuery {
  const { state, view, inboxPage, entry } = search;
  return {
    state: state === "approved" || state === "pending" ? state : "all",
    view: view === "album" || view === "date" ? view : "table",
    page: typeof inboxPage === "string" && /^[1-9]\d{0,5}$/.test(inboxPage) ? Number(inboxPage) : 1,
    entry: z.uuid().safeParse(entry).data,
  };
}

export function inboxHref(query: InboxQuery, status?: string, focus?: string) {
  const params = new URLSearchParams({ state: query.state, view: query.view, inboxPage: String(query.page) });
  if (query.entry) params.set("entry", query.entry);
  if (status) params.set("status", status);
  return "/maintain?" + params + (focus ? "#" + encodeURIComponent(focus) : "");
}

export function legacyReviewHref(id: string) {
  return "/maintain/review/" + id + "?specialized=1";
}
