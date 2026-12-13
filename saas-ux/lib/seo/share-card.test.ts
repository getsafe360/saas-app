import assert from 'node:assert/strict';
import test from 'node:test';

import { parseRollbackRequest } from '@/lib/wordpress/rollback';
import type { WordPressPlannedAction } from '@/lib/wordpress/types';
import { socialTagsFixer } from '@/lib/engine/fixers/wordpress/seo-page';
import { renderShareCard, shareCardParams, SHARE_CARD_HEIGHT, SHARE_CARD_WIDTH } from './share-card';

const brand = { name: 'Example Law', tagline: 'Clear advice for small businesses', logo: 'https://example.com/logo.png' };

test('the card shows the site data, with the same colours for the same site', () => {
  const a = shareCardParams(brand, 'https://www.example.com/');
  assert.equal(a.host, 'example.com');
  assert.equal(a.name, 'Example Law');
  assert.equal(a.logo, 'https://example.com/logo.png');
  assert.deepEqual(shareCardParams(brand, 'https://example.com').palette, a.palette);
});

test('long text is cut, and a logo that is not a public https address is dropped', () => {
  const long = shareCardParams({ name: 'N'.repeat(100), tagline: 'T'.repeat(300), logo: 'http://example.com/a.png' }, 'https://example.com');
  assert.equal(long.name.length, 60);
  assert.equal(long.tagline.length, 120);
  assert.equal(long.logo, null);
  assert.equal(shareCardParams({ name: 'x', logo: 'https://localhost/a.png' }, 'https://example.com').logo, null);
  assert.equal(shareCardParams({ name: 'x', logo: 'https://169.254.169.254/a.png' }, 'https://example.com').logo, null);
  assert.equal(shareCardParams(undefined, 'https://www.example.com').name, 'example.com');
});

test('the rendered card is a 1200 x 630 PNG under the connector limit', async () => {
  const { data, mime } = await renderShareCard({ ...shareCardParams({ ...brand, logo: null }, 'https://example.com'), logo: null });
  const bytes = Buffer.from(data, 'base64');
  assert.equal(mime, 'image/png');
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  assert.equal(bytes.readUInt32BE(16), SHARE_CARD_WIDTH);
  assert.equal(bytes.readUInt32BE(20), SHARE_CARD_HEIGHT);
  assert.ok(bytes.length < 600 * 1024, `card is ${bytes.length} bytes`);
});

test('social tags fix: a 1.15 site without a card gets one, planned as parameters and rendered when sent', async () => {
  const seo = { socialImage: true, shareImage: false, brand: { ...brand, logo: null } } as never; // no logo: the test must not fetch one
  const plan = socialTagsFixer.plan([{ id: 'seo-og-missing' }], { seo, siteUrl: 'https://example.com/' })!;
  assert.match(plan.description, /Media Library/);
  assert.equal((plan.payload as { card: { name: string } }).card.name, 'Example Law');
  assert.equal(JSON.stringify(plan.payload).length < 1000, true, 'the stored plan holds no picture');

  const action = { id: 'run-1', ...plan } as unknown as WordPressPlannedAction;
  const request = socialTagsFixer.toConnectorRequest(action)!;
  assert.deepEqual(request.payload, { enabled: true });
  const prepared = await socialTagsFixer.prepareRequest!(request, action);
  const sent = prepared.payload as { shareImage: { data: string; mime: string } };
  assert.equal(sent.shareImage.mime, 'image/png');
  assert.ok(sent.shareImage.data.length > 100);
});

test('social tags fix: no card for older connectors or a site that already has one', async () => {
  for (const seo of [{ socialImage: true }, { socialImage: true, shareImage: true, brand }]) {
    const plan = socialTagsFixer.plan([{ id: 'seo-og-missing' }], { seo: seo as never, siteUrl: 'https://example.com/' })!;
    assert.deepEqual(plan.payload, { enabled: true });
    const action = { id: 'run-1', ...plan } as unknown as WordPressPlannedAction;
    const request = socialTagsFixer.toConnectorRequest(action)!;
    assert.equal(await socialTagsFixer.prepareRequest!(request, action), request);
  }
});

test('the inverse of a card fix may remove the card, and nothing else about the image', () => {
  const inverse = (payload: Record<string, unknown>) => parseRollbackRequest({ id: 'r', type: 'set_social_tags', payload });
  assert.deepEqual(inverse({ enabled: false, shareImage: null })?.payload, { enabled: false, shareImage: null });
  assert.deepEqual(inverse({ enabled: false, shareImage: { data: 'AAAA', mime: 'image/png' } })?.payload, { enabled: false });
});

test('verification of a card fix also needs the og:image to load as an image', async () => {
  const seo = { socialImage: true, shareImage: false, brand: { ...brand, logo: null } } as never;
  const plan = socialTagsFixer.plan([{ id: 'seo-og-missing' }], { seo, siteUrl: 'https://example.com/' })!;
  const action = { id: 'run-1', ...plan } as unknown as WordPressPlannedAction;
  const home = '<html><head><meta property="og:title" content="A"><meta name="twitter:card" content="summary_large_image"><meta property="og:image" content="/card.png"></head></html>';
  const site = (image: Response) => async (url: string | URL | Request) =>
    String(url).includes('card.png') ? image : new Response(home, { status: 200 });
  const run = (image: Response) => socialTagsFixer.verify({ siteUrl: 'https://example.com/', tokenHash: 'x', action, fetchImpl: site(image) as never });
  assert.equal((await run(new Response('png', { status: 200, headers: { 'content-type': 'image/png' } }))).success, true);
  assert.equal((await run(new Response('nope', { status: 404 }))).success, false);
  assert.equal((await run(new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }))).success, false);
});
