import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createMemory,
  deleteMemory,
  listMemory,
  MemoryError,
  searchMemory,
} from '../../src/server/memoryService.ts';
import type { GatewayDatabaseState } from '../../src/server/types.ts';

function state(): GatewayDatabaseState {
  return { memoryEntries: [], auditEvents: [] } as GatewayDatabaseState;
}

describe('server-side memory', () => {
  it('isolates reads, retrieval, and deletion by account and project', () => {
    const db = state();
    const first = createMemory(db, { accountId: 'usr_a', content: 'Reserve quota before inference', tags: ['quota'] }, 'test').entry;
    const other = createMemory(db, { accountId: 'usr_b', content: 'Reserve quota before inference', tags: ['quota'] }, 'test').entry;
    createMemory(db, { accountId: 'usr_a', projectId: 'proj_other', content: 'Reserve quota before inference', tags: ['quota'] }, 'test');

    assert.deepEqual(listMemory(db, 'usr_a', null).map((entry) => entry.id), [first.id]);
    assert.equal(listMemory(db, 'usr_a').length, 2);
    assert.equal(searchMemory(db, { accountId: 'usr_a', projectId: null, query: 'quota' }).length, 1);
    assert.throws(
      () => deleteMemory(db, { accountId: 'usr_a', id: other.id }, 'test'),
      (error: unknown) => error instanceof MemoryError && error.statusCode === 404
    );
    assert.equal(listMemory(db, 'usr_b').length, 1);
    assert.equal(listMemory(db, 'usr_a', 'proj_other').length, 1);
  });

  it('rejects credentials and duplicate writes without creating a second row', () => {
    const db = state();
    assert.throws(
      () => createMemory(db, { accountId: 'usr_a', content: 'apiKey=sk-alo-ai-secret-value' }, 'test'),
      (error: unknown) => error instanceof MemoryError && error.code === 'sensitive_memory_rejected'
    );
    const first = createMemory(db, { accountId: 'usr_a', content: 'A durable project fact' }, 'test');
    const second = createMemory(db, { accountId: 'usr_a', content: 'A durable project fact' }, 'test');
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(second.entry.id, first.entry.id);
    assert.equal(listMemory(db, 'usr_a').length, 1);
  });
});
