import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thinTermsState, turnOnSchema, worthShowing } from './thin-terms';

test('reads what the connector reports', () => {
  assert.deepEqual(
    thinTermsState({ thinTermNoindex: true, seoPlugin: null, searchVisible: true, thinTerms: { count: 4, minPosts: 3, examples: ['News', '', 7, 'Tips'] } }),
    { on: true, managedByPlugin: false, siteHidden: false, count: 4, minPosts: 3, examples: ['News', 'Tips'] },
  );
  assert.deepEqual(thinTermsState({ seoPlugin: 'yoast', searchVisible: false, thinTerms: { count: -1 } }), { on: false, managedByPlugin: true, siteHidden: true, count: 0, minPosts: 3, examples: [] });
  assert.equal(thinTermsState(undefined).count, 0);
});

test('the card shows only when thin pages exist and nothing else decides it', () => {
  const base = { thinTermNoindex: false, seoPlugin: null, searchVisible: true, thinTerms: { count: 2, minPosts: 3, examples: ['a'] } };
  assert.equal(worthShowing(thinTermsState(base)), true);
  assert.equal(worthShowing(thinTermsState({ ...base, thinTermNoindex: true })), false);
  assert.equal(worthShowing(thinTermsState({ ...base, seoPlugin: 'rank-math' })), false);
  assert.equal(worthShowing(thinTermsState({ ...base, searchVisible: false })), false);
  assert.equal(worthShowing(thinTermsState({ ...base, thinTerms: { count: 0 } })), false);
});

test('switching on needs the owner’s confirmation', () => {
  assert.equal(turnOnSchema.safeParse({ action: 'turn_on' }).success, false);
  assert.equal(turnOnSchema.safeParse({ action: 'turn_on', confirm: true }).success, true);
});
