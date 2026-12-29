import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BROWSE_BY_TYPE,
  COMPANION_REPOS,
  FREE_ALTERNATIVES_DIRECTORY,
  PICK_YOUR_PATH,
} from '../../src/data/freeAlternativesDirectory.ts';

describe('freeAlternativesDirectory', () => {
  it('contains exact counts: 38 ranked + 19 unranked + 5 MCP = 62 entries', () => {
    const ranked = FREE_ALTERNATIVES_DIRECTORY.filter((i) => i.section === 'ranked');
    const unranked = FREE_ALTERNATIVES_DIRECTORY.filter((i) => i.section === 'unranked');
    const mcp = FREE_ALTERNATIVES_DIRECTORY.filter((i) => i.section === 'mcp');

    assert.equal(ranked.length, 38);
    assert.equal(unranked.length, 19);
    assert.equal(mcp.length, 5);
    assert.equal(FREE_ALTERNATIVES_DIRECTORY.length, 62);
  });

  it('has unique IDs, ordered ranks 1..38, valid HTTPS URLs, and setup steps', () => {
    const ids = new Set<string>();
    const ranked = FREE_ALTERNATIVES_DIRECTORY.filter((i) => i.section === 'ranked');

    for (let i = 0; i < ranked.length; i++) {
      assert.equal(ranked[i].rank, i + 1);
    }

    for (const item of FREE_ALTERNATIVES_DIRECTORY) {
      assert.equal(ids.has(item.id), false, `Duplicate id: ${item.id}`);
      ids.add(item.id);
      assert.ok(item.name.trim().length > 0);
      assert.ok(item.summary.trim().length > 0);
      assert.ok(item.setupSteps.length > 0, `Missing setup steps for ${item.id}`);
      assert.ok(item.url.startsWith('https://'), `Non-HTTPS URL for ${item.id}: ${item.url}`);
      assert.ok(item.categories.length > 0, `Missing categories for ${item.id}`);
    }
  });

  it('keeps Pick Your Path targets valid and covers all 11 browse categories', () => {
    const ids = new Set(FREE_ALTERNATIVES_DIRECTORY.map((i) => i.id));
    for (const path of PICK_YOUR_PATH) {
      assert.ok(ids.has(path.targetEntryId), `Missing target ${path.targetEntryId}`);
    }
    assert.equal(BROWSE_BY_TYPE.length, 11);
    for (const cat of BROWSE_BY_TYPE) {
      const count = FREE_ALTERNATIVES_DIRECTORY.filter((i) => i.categories.includes(cat.id)).length;
      assert.ok(count > 0, `Empty category: ${cat.id}`);
    }
    for (const repo of COMPANION_REPOS) {
      assert.ok(repo.url.startsWith('https://github.com/RitOnchain/'));
    }
  });
});
