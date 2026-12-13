import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of an image description names the attachment and the previous text or null', () => {
  const none = parseRollbackRequest({ id: 'r', type: 'set_image_alt', payload: { attachmentId: 41, alt: null, restore: true } });
  assert.deepEqual(none, { id: 'r', type: 'set_image_alt', payload: { attachmentId: 41, alt: null, restore: true } });
  const before = parseRollbackRequest({ id: 'r', type: 'set_image_alt', payload: { attachmentId: 41, alt: 'Old text' } });
  assert.deepEqual(before?.payload, { attachmentId: 41, alt: 'Old text', restore: true });
});

test('an inverse without an attachment or with a non-text value is refused', () => {
  const bad = (payload: Record<string, unknown>) => parseRollbackRequest({ id: 'r', type: 'set_image_alt', payload });
  assert.equal(bad({ alt: null }), null);
  assert.equal(bad({ attachmentId: 0, alt: null }), null);
  assert.equal(bad({ attachmentId: 1.5, alt: null }), null);
  assert.equal(bad({ attachmentId: 41, alt: 7 }), null);
  assert.equal(bad({ attachmentId: 41 }), null);
});
