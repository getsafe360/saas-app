import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of a per-page structured data block is accepted, with the previous block or null', () => {
  const none = parseRollbackRequest({ id: 'r', type: 'set_page_jsonld', payload: { postId: 12, key: 'FAQPage', jsonld: null, restore: true } });
  assert.deepEqual(none, { id: 'r', type: 'set_page_jsonld', payload: { postId: 12, key: 'FAQPage', jsonld: null, restore: true } });
  const before = { '@type': 'FAQPage', mainEntity: [] };
  const some = parseRollbackRequest({ id: 'r', type: 'set_page_jsonld', payload: { postId: 12, key: 'LocalBusiness', jsonld: before } });
  assert.deepEqual(some?.payload, { postId: 12, key: 'LocalBusiness', jsonld: before, restore: true });
});

test('an inverse with an unknown kind, no page or a non-object block is refused', () => {
  const bad = (payload: Record<string, unknown>) => parseRollbackRequest({ id: 'r', type: 'set_page_jsonld', payload });
  assert.equal(bad({ postId: 12, key: 'Product', jsonld: null }), null);
  assert.equal(bad({ key: 'FAQPage', jsonld: null }), null);
  assert.equal(bad({ postId: 0, key: 'FAQPage', jsonld: null }), null);
  assert.equal(bad({ postId: 12, key: 'FAQPage', jsonld: 'text' }), null);
  assert.equal(bad({ postId: 12, key: 'FAQPage', jsonld: [1] }), null);
});
