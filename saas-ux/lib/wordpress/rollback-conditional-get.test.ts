import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of a crawler revalidation change carries the previous setting', () => {
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_conditional_get', payload: { enabled: false } })?.payload, { enabled: false });
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_conditional_get', payload: { enabled: true, extra: 1 } })?.payload, { enabled: true });
});

test('an inverse without a yes/no setting is refused', () => {
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_conditional_get', payload: {} }), null);
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_conditional_get', payload: { enabled: 'on' } }), null);
});
