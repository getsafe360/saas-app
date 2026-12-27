import assert from 'node:assert/strict';
import test from 'node:test';

import { needsYouIssues, stepAfter, type NeedsYouIssue } from './needsYou';

const issue = (id: string, severity: NeedsYouIssue['severity'], fixerId?: string): NeedsYouIssue => ({
  id,
  category: 'security',
  title: id,
  severity,
  fixerId,
});

const list = [issue('a', 'low'), issue('b', 'high', 'fix-b'), issue('c', 'high'), issue('d', 'medium'), issue('e', 'low')];

test('only issues without an automatic fix, most severe first, scan order within a severity', () => {
  assert.deepEqual(needsYouIssues(list).map((i) => i.id), ['c', 'd', 'a', 'e']);
});

test('a site we cannot fix for you lists everything', () => {
  assert.deepEqual(needsYouIssues(list, true).map((i) => i.id), ['b', 'c', 'd', 'a', 'e']);
});

test('steps stay inside the list', () => {
  assert.equal(stepAfter(0, -1, 4), 0);
  assert.equal(stepAfter(3, 1, 4), 3);
  assert.equal(stepAfter(1, 1, 4), 2);
  assert.equal(stepAfter(0, 1, 0), 0);
});
