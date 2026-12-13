import test from 'node:test';
import assert from 'node:assert/strict';
import { extractLinks, redirectApplySchema, suggestTargets, summarize, verdictOf, type LinkResult } from './link-check';

const page = 'https://shop.test/blog/';

test('lists internal links once, without fragments, mail, other hosts, admin, feeds and comment replies', () => {
  const html = `<a href="/about/">About us</a><a href="/about/#team">Team</a><a href="https://shop.test/menu">Menu</a>
  <a href="mailto:a@b.c">m</a><a href="https://other.test/x">x</a><a href="/wp-admin/">a</a><a href="/feed/">f</a>
  <a href="/post/?replytocom=3">r</a><a href="#top">t</a><a href="javascript:void(0)">j</a><a href="../contact">Contact</a><a>none</a>`;
  const links = extractLinks(html, page, 'shop.test');
  assert.deepEqual(links.map((l) => l.url), ['https://shop.test/about/', 'https://shop.test/menu', 'https://shop.test/contact']);
  assert.equal(links[0].text, 'About us');
});

test('at most 60 links per page', () => {
  const many = Array.from({ length: 90 }, (_, i) => `<a href="/p${i}">p</a>`).join('');
  assert.equal(extractLinks(many, page, 'shop.test').length, 60);
});

test('only a 404 or 410 is broken; errors and timeouts are never called broken', () => {
  const r = (status: number, hops = 0): LinkResult => ({ status, hops, finalUrl: 'https://shop.test/x' });
  assert.equal(verdictOf(r(404)), 'broken');
  assert.equal(verdictOf(r(410, 1)), 'broken');
  assert.equal(verdictOf(r(500)), 'unchecked');
  assert.equal(verdictOf(r(403)), 'unchecked');
  assert.equal(verdictOf(r(0)), 'unchecked');
  assert.equal(verdictOf(r(200)), 'ok');
  assert.equal(verdictOf(r(200, 1)), 'redirect');
  assert.equal(verdictOf(r(200, 2)), 'chain');
});

test('summary lists broken links first with where they are linked from, and counts the rest', () => {
  const l = (path: string, text = 'x') => ({ url: `https://shop.test${path}`, text });
  const pages = [
    { path: '/', links: [l('/gone', 'Old menu'), l('/ok'), l('/moved'), l('/chain'), l('/flaky')] },
    { path: '/blog/', links: [l('/gone', 'Menu')] },
  ];
  const results = new Map<string, LinkResult>([
    ['https://shop.test/gone', { status: 404, hops: 0, finalUrl: 'https://shop.test/gone' }],
    ['https://shop.test/ok', { status: 200, hops: 0, finalUrl: 'https://shop.test/ok' }],
    ['https://shop.test/moved', { status: 200, hops: 1, finalUrl: 'https://shop.test/new' }],
    ['https://shop.test/chain', { status: 200, hops: 3, finalUrl: 'https://shop.test/end' }],
    ['https://shop.test/flaky', { status: 503, hops: 0, finalUrl: 'https://shop.test/flaky' }],
  ]);
  const s = summarize(pages, results);
  assert.deepEqual([s.checked, s.unchecked, s.redirects], [4, 1, 1]);
  assert.deepEqual(s.problems.map((p) => [p.path, p.kind]), [['/gone', 'broken'], ['/chain', 'chain']]);
  assert.deepEqual(s.problems[0].foundOn, [{ path: '/', text: 'Old menu' }, { path: '/blog/', text: 'Menu' }]);
  assert.equal(s.problems[1].finalPath, '/end');
});

test('a link nobody got a result for counts as unchecked', () => {
  const s = summarize([{ path: '/', links: [{ url: 'https://shop.test/a', text: '' }] }], new Map());
  assert.deepEqual([s.checked, s.unchecked, s.problems.length], [0, 1, 0]);
});

test('suggests pages that share the words of the broken address, and nothing when nothing matches', () => {
  const pages = [
    { path: '/cakes/wedding-cakes/', title: 'Wedding cakes' },
    { path: '/contact/', title: 'Contact us' },
    { path: '/cakes/', title: 'Our cakes' },
  ];
  assert.deepEqual(suggestTargets('/old/wedding-cake-designs', pages).map((p) => p.path), []);
  assert.deepEqual(suggestTargets('/wedding-cakes-2019', pages).map((p) => p.path), ['/cakes/wedding-cakes/', '/cakes/']);
  assert.deepEqual(suggestTargets('/zzz-unrelated', pages), []);
  assert.deepEqual(suggestTargets('/123', pages), []);
});

test('apply input takes 1 to 10 site paths and nothing else', () => {
  const ok = (from: string, to: string) => redirectApplySchema.safeParse({ action: 'apply', redirects: [{ from, to }] }).success;
  assert.equal(ok('/old', '/new'), true);
  assert.equal(ok('/old', 'https://evil.test/'), false);
  assert.equal(ok('/old', '//evil.test'), false);
  assert.equal(ok('old', '/new'), false);
  assert.equal(redirectApplySchema.safeParse({ action: 'apply', redirects: [] }).success, false);
});
