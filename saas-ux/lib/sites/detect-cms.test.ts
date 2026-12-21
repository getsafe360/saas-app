import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeWordPress } from './detect-cms';

test('WordPress pages are recognised by their assets, generator tag or REST link', () => {
  assert.equal(looksLikeWordPress('<link rel="stylesheet" href="/wp-content/themes/x/style.css">'), true);
  assert.equal(looksLikeWordPress('<meta name="generator" content="WordPress 6.9">'), true);
  assert.equal(looksLikeWordPress('<link rel="https://api.w.org/" href="https://x.test/wp-json/">'), true);
});

test('other sites are not flagged', () => {
  assert.equal(looksLikeWordPress('<html><body><script src="/_next/static/app.js"></script></body></html>'), false);
  assert.equal(looksLikeWordPress('<meta name="generator" content="Shopify">'), false);
});
