import type { PoolClient } from "pg";
import type { reviewDisplayBlob } from "@/features/intake/review-display";

type Transaction = <T>(run: (db: PoolClient) => Promise<T>) => Promise<T>;
type Options = { root: string; blob: ReturnType<typeof reviewDisplayBlob>; signal: AbortSignal };

// Keep the worker's hook and saved settings while new submissions require manual review.
export const createAutoApprover: (transaction: Transaction, options: Options) => (db: PoolClient) => Promise<void> =
  () => async () => {};
