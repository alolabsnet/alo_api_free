import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('persisted memory is recovered by a fresh state-store load', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-memory-restart-'));
  const previous = process.env.ALO_GATEWAY_DATA_DIR;
  process.env.ALO_GATEWAY_DATA_DIR = directory;
  try {
    const store = await import('../../src/server/store.ts');
    const memory = await import('../../src/server/memoryService.ts');
    store.reloadState();
    const state = store.loadState();
    const created = memory.createMemory(state, {
      accountId: 'usr_restart',
      content: 'Recover this project fact after restart',
      tags: ['restart'],
    }, 'test');
    store.saveState(state);

    store.reloadState();
    const recovered = store.loadState();
    const entries = memory.listMemory(recovered, 'usr_restart');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, created.entry.id);
    assert.equal(entries[0].content, 'Recover this project fact after restart');
    assert.equal(memory.searchMemory(recovered, { accountId: 'usr_restart', query: 'restart' }).length, 1);
  } finally {
    if (previous === undefined) delete process.env.ALO_GATEWAY_DATA_DIR;
    else process.env.ALO_GATEWAY_DATA_DIR = previous;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
