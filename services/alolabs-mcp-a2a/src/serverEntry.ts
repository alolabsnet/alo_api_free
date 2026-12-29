import { loadServiceConfig } from './clients.ts';
import { createA2aServer } from './a2aHub.ts';

const cfg = loadServiceConfig();
const port = Number(process.env.PORT || '8788') || 8788;
const host = process.env.HOST || '127.0.0.1';
const intervalMs = Math.max(30000, Number(process.env.MONITOR_INTERVAL_MS || '300000') || 300000);

const { server, runMonitorCycle } = createA2aServer(cfg);

server.listen(port, host, () => {
  console.log(`[alolabs-a2a] listening on http://${host}:${port} (internal Bearer auth required)`);
});

const timer = setInterval(() => {
  void runMonitorCycle().catch((err) => {
    console.error('[alolabs-a2a] monitor error:', err instanceof Error ? err.message : String(err));
  });
}, intervalMs);
timer.unref();

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    clearInterval(timer);
    server.close(() => process.exit(0));
  });
}
