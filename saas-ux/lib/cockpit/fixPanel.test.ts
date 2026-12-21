import test from 'node:test';
import assert from 'node:assert/strict';
import { fixProgress, groupFixes, type FixIssue } from './fixPanel';

const issue = (id: string, fixerId?: string, category = 'security'): FixIssue => ({
  id,
  category,
  title: id,
  severity: 'medium',
  fixerId,
});

test('issues are grouped by the fixer that applies them, and the rest are left out', () => {
  const groups = groupFixes([issue('a', 'headers'), issue('b', 'headers'), issue('c', 'title', 'seo'), issue('d')]);
  assert.deepEqual(
    groups.map((g) => [g.fixerId, g.issues.map((i) => i.id)]),
    [['headers', ['a', 'b']], ['title', ['c']]],
  );
});

test('progress counts fixed issues out of the fixable ones', () => {
  const issues = [issue('a', 'headers'), issue('b', 'headers'), issue('c', 'title'), issue('d')];
  assert.deepEqual(fixProgress(issues, { a: 'fixed', b: 'fixed', c: 'working' }), { done: 2, total: 3 });
  assert.deepEqual(fixProgress(issues, {}), { done: 0, total: 3 });
});
