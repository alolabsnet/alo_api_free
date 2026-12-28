/**
 * Child-process worker for multi-process tests.
 *
 * This file is NOT a test: it is spawned by tests/integration/multiProcess.test.ts
 * so coordination claims are demonstrated with independent OS processes rather
 * than with two modules in one event loop. Each mode prints one JSON line and
 * exits; failures exit non-zero with the error on stderr.
 */
import type { GuardWorkerInput } from "./guardWorkerTypes";

async function main(): Promise<void> {
  const raw = process.argv[2];
  if (!raw) throw new Error("missing worker input");
  const input = JSON.parse(raw) as GuardWorkerInput;
  process.env.ALO_GATEWAY_DATA_DIR = input.dataDir;
  process.env.ALO_FILE_LOCK_DIR = input.lockDir;
  process.env.ALO_ACCOUNT_GUARD_STORE = "durable";

  const output = (payload: Record<string, unknown>) => {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
  };

  if (input.mode === "reserve") {
    const { reserveAccountTokensShared } = await import("../../../src/core/gateway/accountGuardShared");
    let admitted = 0;
    for (let i = 0; i < (input.iterations ?? 1); i += 1) {
      const result = await reserveAccountTokensShared({
        accountId: input.accountId!,
        estimatedTokens: input.tokens ?? 100,
        dailyTokenQuota: input.quota ?? 1000,
        usedTokensToday: input.usedTokensToday ?? 0,
        ttlMs: input.ttlMs
      });
      if (result.ok) admitted += 1;
    }
    output({ admitted });
    return;
  }

  if (input.mode === "crashReserve") {
    const { reserveAccountTokensShared } = await import("../../../src/core/gateway/accountGuardShared");
    const result = await reserveAccountTokensShared({
      accountId: input.accountId!,
      estimatedTokens: input.tokens ?? 100,
      dailyTokenQuota: input.quota ?? 150,
      usedTokensToday: 0,
      ttlMs: input.ttlMs ?? 1200
    });
    output({ admitted: result.ok ? 1 : 0 });
    // Deliberate crash: no release, no graceful shutdown.
    process.exit(0);
  }

  if (input.mode === "mutate") {
    const store = await import("../../../src/core/gateway/gatewayStore");
    for (let i = 0; i < (input.iterations ?? 1); i += 1) {
      await store.appendRotationEvent({
        provider: "custom",
        accountId: `worker-${process.pid}`,
        accountLabel: `worker ${process.pid}`,
        action: "keep",
        reasonCode: "success",
        healthStatus: "healthy",
        confidence: 0.5,
        rationale: `worker event ${i}`,
        source: "manual"
      });
    }
    output({ written: input.iterations ?? 1 });
    return;
  }

  if (input.mode === "record") {
    const store = await import("../../../src/core/gateway/gatewayStore");
    for (let i = 0; i < (input.iterations ?? 1); i += 1) {
      await store.recordAccountOutcome({
        accountId: input.accountId!,
        success: true,
        tokensUsed: input.tokens ?? 3
      });
    }
    output({ recorded: input.iterations ?? 1 });
    return;
  }

  if (input.mode === "crashLock") {
    const { acquireFileLock } = await import("../../../src/core/storage/fileLock");
    const lock = await acquireFileLock(input.leaseName ?? "gateway-store", {
      ttlMs: input.leaseTtlMs ?? 1500,
      timeoutMs: 5_000
    });
    output({ held: Boolean(lock), owner: lock.ownerId });
    process.exit(0);
  }

  if (input.mode === "lease") {
    const { tryAcquireLease } = await import("../../../src/core/storage/fileLock");
    const lease = tryAcquireLease(input.leaseName ?? "rotation-loop-tick", input.leaseTtlMs ?? 60_000);
    output({ acquired: Boolean(lease) });
    if (lease) {
      await new Promise((resolve) => setTimeout(resolve, input.holdMs ?? 250));
      await lease.release();
    }
    return;
  }

  throw new Error(`unknown worker mode: ${input.mode}`);
}

main().catch((err) => {
  process.stderr.write(`${err?.stack || err}\n`);
  process.exit(1);
});
