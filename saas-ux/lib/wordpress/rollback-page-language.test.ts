import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of a page language change carries the previous setting', () => {
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_page_language', payload: { enabled: false } })?.payload, { enabled: false });
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_page_language', payload: { enabled: true, extra: 1 } })?.payload, { enabled: true });
});

test('an inverse without a yes/no setting is refused', () => {
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_page_language', payload: {} }), null);
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_page_language', payload: { enabled: 'yes' } }), null);
});
