/** Input contract for guardWorker.ts (kept separate so type-checking does not execute it). */
export interface GuardWorkerInput {
  mode: "reserve" | "crashReserve" | "mutate" | "record" | "lease" | "crashLock";
  dataDir: string;
  lockDir: string;
  accountId?: string;
  quota?: number;
  tokens?: number;
  usedTokensToday?: number;
  iterations?: number;
  ttlMs?: number;
  leaseName?: string;
  leaseTtlMs?: number;
  holdMs?: number;
}
