import test from 'node:test';
import assert from 'node:assert/strict';
import { transformToSiteCockpitResponse } from './transform-api-data';

test('content advice comes with one message key per sentence, in the same order', () => {
  const data = transformToSiteCockpitResponse({
    url: 'https://example.com',
    meta: { title: 'Hi', titleLen: 2, description: '', descriptionLen: 0 },
    dom: { h1Count: 2 },
    siteLang: '',
  });
  const content = data.content;
  assert.equal(content.recommendations.length, 4);
  assert.deepEqual(content.recommendationKeys, ['titleShort', 'descAdd', 'h1Many', 'lang']);
});
