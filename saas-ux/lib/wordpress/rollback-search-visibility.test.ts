import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of a visibility change carries the previous setting', () => {
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_search_visibility', payload: { visible: false } })?.payload, { visible: false, restore: true });
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_search_visibility', payload: { visible: true, restore: true } })?.payload, { visible: true, restore: true });
});

test('an inverse without a yes/no setting is refused', () => {
  const bad = (payload: Record<string, unknown>) => parseRollbackRequest({ id: 'r', type: 'set_search_visibility', payload });
  assert.equal(bad({}), null);
  assert.equal(bad({ visible: 'no' }), null);
  assert.equal(bad({ visible: 0 }), null);
});
