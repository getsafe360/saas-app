import test from 'node:test';
import assert from 'node:assert/strict';
import { altCandidates, altApplySchema, checkAlt, findMissingAlt, stillMissing } from './image-alt';

const page = 'https://shop.test/about/';
const html = `<main><h2>Our bakery</h2>
<figure><img src="/wp-content/uploads/loaf.jpg" width="800" height="600"><figcaption>Fresh rye</figcaption></figure>
<img src="/wp-content/uploads/hero.jpg" alt="">
<img src="/wp-content/uploads/logo.svg">
<img src="/pixel.gif" width="1" height="1">
<img src="https://cdn.other.test/x.jpg">
<img src="data:image/png;base64,AAAA">
<img data-src="/wp-content/uploads/lazy.webp">
<img src="/wp-content/uploads/loaf.jpg"></main>`;

test('finds images with no alt attribute on this host, once each, with their context', () => {
  const found = findMissingAlt(html, page, 'shop.test');
  assert.deepEqual(found.map((f) => f.src), ['https://shop.test/wp-content/uploads/loaf.jpg', 'https://shop.test/wp-content/uploads/lazy.webp']);
  assert.match(found[0].context, /Caption: Fresh rye/);
  assert.match(found[0].context, /Nearby heading: Our bakery/);
});

test('an empty alt, svg, tiny images, other hosts and data uris are left alone', () => {
  const srcs = findMissingAlt(html, page, 'shop.test').map((f) => f.src).join(' ');
  for (const skipped of ['hero.jpg', 'logo.svg', 'pixel.gif', 'other.test', 'data:']) assert.ok(!srcs.includes(skipped), skipped);
});

test('at most eight images per page', () => {
  const many = Array.from({ length: 20 }, (_, i) => `<img src="/i${i}.jpg">`).join('');
  assert.equal(findMissingAlt(many, page, 'shop.test').length, 8);
});

test('candidate pages are the crawled pages with missing alt, most first, noindex excluded', () => {
  const p = (url: string, missing: number, noindex = false) => ({ url, imagesWithoutAlt: missing, noindex }) as never;
  const out = altCandidates([p('https://shop.test/a', 1), p('https://shop.test/b?x=1', 5), p('https://shop.test/c', 0), p('https://shop.test/d', 9, true)]);
  assert.deepEqual(out, [{ path: '/b?x=1', missing: 5 }, { path: '/a', missing: 1 }]);
});

test('checkAlt accepts a plain sentence and drops filler, short, long, markup and file names', () => {
  assert.equal(checkAlt('  Fresh rye loaves cooling on a wooden rack '), 'Fresh rye loaves cooling on a wooden rack');
  for (const bad of ['', 'Loaf', 'Image of bread on a table', 'A photo of bread on a table', '<b>Bread</b> on a table', 'See https://x.test/a.jpg for bread', 'IMG_2231.jpg', 'x'.repeat(126)]) {
    assert.equal(checkAlt(bad), null, bad);
  }
});

test('apply input needs a path and 1 to 8 items with an address', () => {
  assert.ok(altApplySchema.safeParse({ action: 'apply', path: '/a', items: [{ src: 'https://shop.test/a.jpg', alt: 'Text here' }] }).success);
  assert.ok(!altApplySchema.safeParse({ action: 'apply', path: 'a', items: [{ src: 'https://shop.test/a.jpg', alt: 'x' }] }).success);
  assert.ok(!altApplySchema.safeParse({ action: 'apply', path: '/a', items: [] }).success);
});

test('stillMissing tells which changed images the page still shows without alt', () => {
  const after = '<img src="/a.jpg" alt="Done"><img src="/b.jpg">';
  const left = stillMissing(after, page, 'shop.test', ['https://shop.test/a.jpg', 'https://shop.test/b.jpg']);
  assert.deepEqual([...left], ['https://shop.test/b.jpg']);
});
