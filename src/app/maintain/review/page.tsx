import { redirect } from "next/navigation";
import { inboxPageSize, readInboxSubmissions, reviewScope } from "@/features/review/store";
import { withWebsiteDb } from "@/lib/supabase/database";
import { inboxHref, readInboxQuery, type InboxSearch } from "./query";

export default async function ReviewPage({ searchParams }: { searchParams: Promise<InboxSearch> }) {
  const scope = await reviewScope();
  if (!scope) redirect("/maintain/login");
  const search = await searchParams;
  const query = readInboxQuery(search);
  if (!search.state && scope.sample && scope.ready) {
    // Older sample links let maintainers find and withdraw a fixture after approval.
    const state = await withWebsiteDb(async (db) => {
      const rows = await readInboxSubmissions(db, scope, "approved", 1);
      return rows.length && rows.length <= inboxPageSize ? "approved" : query.state;
    });
    redirect(inboxHref({ ...query, state }));
  }
  redirect(inboxHref(query));
}
