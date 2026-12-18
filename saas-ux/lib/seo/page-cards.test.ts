import assert from 'node:assert/strict';
import test from 'node:test';
import { chunk, createSchema, pageCardParams, pageCardsState, pickPages, worthShowing } from './page-cards';

const c = (id: number) => ({ id, title: `Page ${id}`, url: `https://example.com/${id}/` });

test('the state keeps only usable candidates and counts the existing cards', () => {
  const state = pageCardsState({ socialTags: true, pageCards: { count: 3, candidates: [c(1), { id: 0, title: 'x', url: 'u' }, { id: 2, title: ' ', url: 'u' }, c(4)] } });
  assert.deepEqual(state.candidates.map((x) => x.id), [1, 4]);
  assert.equal(state.count, 3);
  assert.equal(state.socialTagsOn, true);
  assert.equal(worthShowing(state), true);
  assert.equal(worthShowing(pageCardsState(undefined)), false);
  assert.equal(pageCardsState({ pageCards: { count: -2, candidates: [] } }).count, 0);
});

test('a card shows the page title big and the site small, with the same colours as the site card', () => {
  const p = pageCardParams({ title: 'How  to\n choose a lawyer' }, { name: 'Example Law', tagline: 't', logo: null }, 'https://www.example.com/');
  assert.equal(p.title, 'How to choose a lawyer');
  assert.equal(p.siteName, 'Example Law');
  assert.equal(p.host, 'example.com');
  assert.equal(pageCardParams({ title: 'x'.repeat(300) }, undefined, 'https://example.com').title.length, 110);
});

test('a run draws at most ten pages, the chosen ones first, in batches of five', () => {
  const all = Array.from({ length: 14 }, (_, i) => c(i + 1));
  assert.equal(pickPages(all).length, 10);
  assert.deepEqual(pickPages(all, [3, 99, 5]).map((x) => x.id), [3, 5]);
  assert.deepEqual(chunk(pickPages(all)).map((b) => b.length), [5, 5]);
});

test('creating needs the owner to confirm', () => {
  assert.equal(createSchema.safeParse({ action: 'create' }).success, false);
  assert.equal(createSchema.safeParse({ action: 'create', confirm: false }).success, false);
  assert.equal(createSchema.safeParse({ action: 'create', confirm: true, postIds: [1, 2] }).success, true);
  assert.equal(createSchema.safeParse({ action: 'create', confirm: true, postIds: [0] }).success, false);
});
