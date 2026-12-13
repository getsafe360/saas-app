import assert from 'node:assert/strict';
import test from 'node:test';

import { parseSharePreview, withImageCheck } from './share-preview';

const page = (head: string) => `<html><head>${head}</head><body></body></html>`;
const codes = (html: string) => parseSharePreview(html, 'https://www.example.com/').issues.map((i) => i.code);

test('reads the Open Graph tags and resolves a relative image', () => {
  const preview = parseSharePreview(
    page(`<title>Home</title>
      <meta property="og:title" content="Example Law">
      <meta property="og:description" content="Advice for small businesses that need clear answers about contracts and disputes.">
      <meta property="og:image" content="/share.png">
      <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
      <meta name="twitter:card" content="summary_large_image">`),
    'https://www.example.com/',
  );
  assert.equal(preview.title, 'Example Law');
  assert.equal(preview.image, 'https://www.example.com/share.png');
  assert.equal(preview.host, 'example.com');
  assert.equal(preview.siteName, 'example.com');
  assert.deepEqual(preview.sources, { title: 'og', description: 'og', image: 'og' });
  assert.deepEqual(preview.issues, []);
});

test('falls back to the Twitter tags, then the page title and description, like the platforms do', () => {
  const preview = parseSharePreview(
    page(`<title>Plain title</title><meta name="description" content="A page description that is long enough to be shown in full by every platform.">
      <meta name="twitter:image" content="https://cdn.example.com/a.jpg">`),
    'https://example.com/',
  );
  assert.equal(preview.title, 'Plain title');
  assert.equal(preview.sources.title, 'page');
  assert.equal(preview.sources.description, 'page');
  assert.equal(preview.sources.image, 'twitter');
});

test('a page with no sharing tags and no title fails on title, description and image', () => {
  assert.deepEqual(codes(page('')), ['no-title', 'no-description', 'no-image', 'no-twitter-card']);
});

test('flags long titles, short and long descriptions, plain-http and size-less images', () => {
  const long = 'x'.repeat(80);
  assert.ok(codes(page(`<meta property="og:title" content="${long}">`)).includes('title-long'));
  assert.ok(codes(page('<meta property="og:description" content="Too short">')).includes('description-short'));
  assert.ok(codes(page(`<meta property="og:description" content="${'y'.repeat(250)}">`)).includes('description-long'));
  const image = codes(page('<meta property="og:image" content="http://example.com/a.png">'));
  assert.ok(image.includes('image-not-https') && image.includes('no-image-size'));
});

test('an image address that is not a web address is unusable, not missing', () => {
  assert.ok(codes(page('<meta property="og:image" content="javascript:alert(1)">')).includes('image-unusable'));
});

test('the image fetch adds unusable and too-large findings', () => {
  const preview = parseSharePreview(page('<meta property="og:image" content="https://example.com/a.png">'), 'https://example.com/');
  const broken = withImageCheck(preview, { ok: false, status: 404, contentType: null, bytes: null });
  assert.equal(broken.issues[0].code, 'image-unusable');
  const html = withImageCheck(preview, { ok: true, status: 200, contentType: 'text/html', bytes: 10 });
  assert.equal(html.issues[0].code, 'image-unusable');
  const huge = withImageCheck(preview, { ok: true, status: 200, contentType: 'image/png', bytes: 9 * 1024 * 1024 });
  assert.ok(huge.issues.some((i) => i.code === 'image-too-large'));
  const fine = withImageCheck(preview, { ok: true, status: 200, contentType: 'image/png', bytes: 1000 });
  assert.ok(!fine.issues.some((i) => i.code === 'image-unusable' || i.code === 'image-too-large'));
});
