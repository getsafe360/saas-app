import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of creating page images removes exactly those pages\' cards', () => {
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_page_social_images', payload: { remove: [4, 9], images: [{ postId: 1 }] } })?.payload, { remove: [4, 9] });
});

test('an inverse that is empty, not a list of post numbers, or adds images is refused', () => {
  for (const remove of [undefined, [], [0], [-1], [1.5], ['3'], Array.from({ length: 201 }, (_, i) => i + 1)]) {
    assert.equal(parseRollbackRequest({ id: 'r', type: 'set_page_social_images', payload: { remove } }), null);
  }
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_page_social_images', payload: { images: [{ postId: 1 }] } }), null);
});
