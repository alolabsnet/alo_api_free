#!/usr/bin/env tsx
/**
 * Initializes the 3 ALO Labs Uteke shared memory Rooms over HTTP.
 * Safe to run repeatedly; never logs tokens.
 *
 * Usage:
 *   UTEKE_URL=http://127.0.0.1:8767 npx tsx scripts/init-uteke-rooms.ts
 */

export const ALO_UTEKE_ROOMS = [
  {
    room: 'room:quota-ops',
    purpose: 'Live free-pool status, reset windows, active combo switches, and 429 cooldown logs.',
  },
  {
    room: 'room:alolabs-code',
    purpose: 'Architecture decisions, verified deploy commands, and bug fixes for ALO Labs services.',
  },
  {
    room: 'room:alolabs-design',
    purpose: 'Official ALO Labs brand tokens (#101D50, #1454B8, #F4510B), UI rules, and copy patterns.',
  },
];

async function initRooms() {
  const baseUrl = (process.env.UTEKE_URL || 'http://127.0.0.1:8767').replace(/\/+$/, '');
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('UTEKE_URL must use http:// or https://');
  }

  for (const r of ALO_UTEKE_ROOMS) {
    const res = await fetch(`${baseUrl}/api/memory/remember`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room: r.room,
        text: `[ALO Labs Room Bootstrap] ${r.room}: ${r.purpose}`,
        tags: ['bootstrap', 'alolabs', r.room],
      }),
    });
    if (!res.ok) {
      throw new Error(`Failed to initialize ${r.room}: HTTP ${res.status}`);
    }
    console.log(`[uteke-init] initialized ${r.room} (HTTP ${res.status})`);
  }
}

initRooms().catch((err) => {
  console.error('[uteke-init] error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
