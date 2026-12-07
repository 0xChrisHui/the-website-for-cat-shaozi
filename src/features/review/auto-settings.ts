import type { PoolClient } from "pg";
import { z } from "zod";
import { lockExportScope } from "@/features/foundation/private-export";

const key = "review.auto-approval";
const senderHash = z.string().regex(/^[a-f0-9]{64}$/);
const mode = "pending-history-v1";
const setting = z.object({ mode: z.enum([mode, "new-submissions-v1"]), sender: senderHash, confirmedAt: z.iso.datetime() });

export async function readAutoApproval(db: PoolClient) {
  const { rows: [row] } = await db.query<{ version: number; value: unknown }>(
    "select version,value from site_settings where key=$1", [key],
  );
  const parsed = setting.safeParse(row?.value);
  return row && parsed.success ? { ...parsed.data, version: row.version } : null;
}

export async function changeAutoApproval(db: PoolClient, enabled: boolean, sender: string) {
  await lockExportScope(db, null);
  await db.query(`
    insert into site_settings (key,version,value) values ($1,1,
      case when $2::boolean then jsonb_build_object('sender',$3::text,'mode',$4::text,
        'confirmedAt',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
      else '{}'::jsonb end)
    on conflict (key) do update set version=site_settings.version+1,value=excluded.value
  `, [key, enabled, enabled ? senderHash.parse(sender) : null, mode]);
}
