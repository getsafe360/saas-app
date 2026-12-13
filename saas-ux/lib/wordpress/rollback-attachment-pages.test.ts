import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of a media pages change carries the previous setting and is marked as an undo', () => {
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_attachment_pages', payload: { enabled: true } })?.payload, { enabled: true, restore: true });
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_attachment_pages', payload: { enabled: false, restore: false } })?.payload, { enabled: false, restore: true });
});

test('an inverse without a yes/no setting is refused', () => {
  const bad = (payload: Record<string, unknown>) => parseRollbackRequest({ id: 'r', type: 'set_attachment_pages', payload });
  assert.equal(bad({}), null);
  assert.equal(bad({ enabled: 'yes' }), null);
});
