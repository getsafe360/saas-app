import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of an fallback description change carries the previous setting', () => {
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_meta_fallback', payload: { enabled: false } })?.payload, { enabled: false });
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_meta_fallback', payload: { enabled: true, extra: 1 } })?.payload, { enabled: true });
});

test('an inverse without a yes/no setting is refused', () => {
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_meta_fallback', payload: {} }), null);
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_meta_fallback', payload: { enabled: 'on' } }), null);
});
