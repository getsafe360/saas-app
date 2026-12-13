import { test } from 'node:test';
import assert from 'node:assert/strict';
import { archiveNoindexState, turnOnSchema, worthShowing } from './archive-noindex';

test('reads what the connector reports', () => {
  assert.deepEqual(archiveNoindexState({ archiveNoindex: true, seoPlugin: null, searchVisible: true, postCount: 12, singleAuthor: true }), { on: true, managedByPlugin: false, siteHidden: false, postCount: 12, singleAuthor: true });
  assert.deepEqual(archiveNoindexState({ seoPlugin: 'yoast', searchVisible: false, postCount: -2.5 }), { on: false, managedByPlugin: true, siteHidden: true, postCount: 0, singleAuthor: false });
  assert.deepEqual(archiveNoindexState(undefined), { on: false, managedByPlugin: false, siteHidden: false, postCount: 0, singleAuthor: false });
});

test('the card shows only when nothing else decides it and posts exist', () => {
  const base = { archiveNoindex: false, seoPlugin: null, searchVisible: true, postCount: 5 };
  assert.equal(worthShowing(archiveNoindexState(base)), true);
  assert.equal(worthShowing(archiveNoindexState({ ...base, archiveNoindex: true })), false);
  assert.equal(worthShowing(archiveNoindexState({ ...base, seoPlugin: 'rank-math' })), false);
  assert.equal(worthShowing(archiveNoindexState({ ...base, searchVisible: false })), false);
  assert.equal(worthShowing(archiveNoindexState({ ...base, postCount: 0 })), false);
});

test('switching on needs the owner’s confirmation', () => {
  assert.equal(turnOnSchema.safeParse({ action: 'turn_on' }).success, false);
  assert.equal(turnOnSchema.safeParse({ action: 'turn_on', confirm: false }).success, false);
  assert.equal(turnOnSchema.safeParse({ action: 'turn_off', confirm: true }).success, false);
  assert.equal(turnOnSchema.safeParse({ action: 'turn_on', confirm: true }).success, true);
});
