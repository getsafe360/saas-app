import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptProfiles, cleanProfileUrl, extractProfiles, mergeSameAs, organizationSameAs, profilesApplySchema } from './brand-profiles';

const url = (v: string) => cleanProfileUrl(v)?.url ?? null;

test('profile links reduce to the profile address', () => {
  assert.equal(url('https://www.facebook.com/nordlicht.bakery/?ref=page'), 'https://www.facebook.com/nordlicht.bakery');
  assert.equal(url('http://facebook.com/profile.php?id=100012345678'), 'https://www.facebook.com/profile.php?id=100012345678');
  assert.equal(url('https://instagram.com/nordlicht/'), 'https://www.instagram.com/nordlicht');
  assert.equal(url('https://twitter.com/nordlicht'), 'https://x.com/nordlicht');
  assert.equal(url('https://www.linkedin.com/company/nordlicht-bakery/about/'), 'https://www.linkedin.com/company/nordlicht-bakery');
  assert.equal(url('https://www.youtube.com/@nordlicht'), 'https://www.youtube.com/@nordlicht');
  assert.equal(url('https://youtube.com/channel/UC123abc'), 'https://www.youtube.com/channel/UC123abc');
  assert.equal(url('https://www.tiktok.com/@nordlicht?lang=en'), 'https://www.tiktok.com/@nordlicht');
  assert.equal(url('https://github.com/nordlicht/some-repo'), 'https://github.com/nordlicht');
  assert.equal(url('https://en.wikipedia.org/wiki/Nordlicht_Bakery'), 'https://en.wikipedia.org/wiki/Nordlicht_Bakery');
  assert.equal(url('https://www.wikidata.org/wiki/Q42'), 'https://www.wikidata.org/wiki/Q42');
  assert.equal(url('https://www.crunchbase.com/organization/nordlicht'), 'https://www.crunchbase.com/organization/nordlicht');
});

test('share buttons, posts, feature pages and other sites are not profiles', () => {
  for (const bad of [
    'https://www.facebook.com/sharer/sharer.php?u=https://shop.test', 'https://www.facebook.com/', 'https://www.facebook.com/plugins/like.php',
    'https://twitter.com/intent/tweet?text=x', 'https://x.com/share?url=a', 'https://x.com/i/web/status/1',
    'https://www.instagram.com/p/Cabc123/', 'https://www.instagram.com/reel/abc/', 'https://www.linkedin.com/sharing/share-offsite/?url=a',
    'https://www.linkedin.com/feed/', 'https://www.youtube.com/watch?v=abc', 'https://www.youtube.com/', 'https://www.pinterest.com/pin/create/button/',
    'https://en.wikipedia.org/wiki/Special:Search', 'https://example.com/nordlicht', 'mailto:a@b.c', 'not a url', 'https://evil-facebook.com/x',
  ]) assert.equal(url(bad), null, bad);
});

test('finds each profile on a page once, in page order', () => {
  const html = `<footer><a href="https://facebook.com/nordlicht">f</a><a href="https://www.facebook.com/nordlicht/">again</a>
  <a href="https://twitter.com/intent/tweet?text=hi">share</a><a href="https://instagram.com/nordlicht">i</a><a href="/about">about</a></footer>`;
  assert.deepEqual(extractProfiles(html).map((p) => p.network), ['facebook', 'instagram']);
});

test('reads the sameAs list of the page markup', () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"Organization","sameAs":["https://x.com/a","https://www.facebook.com/a"]},{"@type":"WebSite"}]}</script><script type="application/ld+json">{broken</script>`;
  assert.deepEqual(organizationSameAs(html), ['https://x.com/a', 'https://www.facebook.com/a']);
  assert.deepEqual(organizationSameAs('<p>none</p>'), []);
});

test('what the person sends is reduced again, so only known profile addresses get through', () => {
  assert.deepEqual(acceptProfiles(['https://facebook.com/a/?x=1', 'https://www.facebook.com/a', 'https://evil.test/a', 'https://twitter.com/intent/tweet']), ['https://www.facebook.com/a']);
});

test('the stored list keeps what was there, adds without duplicates and never passes ten', () => {
  assert.deepEqual(mergeSameAs(['https://x.com/a'], ['https://X.com/a', 'https://github.com/a']), ['https://x.com/a', 'https://github.com/a']);
  const many = Array.from({ length: 12 }, (_, i) => `https://github.com/u${i}`);
  assert.equal(mergeSameAs([], many).length, 10);
});

test('apply input takes 1 to 10 addresses', () => {
  assert.equal(profilesApplySchema.safeParse({ action: 'apply', urls: ['https://x.com/a'] }).success, true);
  assert.equal(profilesApplySchema.safeParse({ action: 'apply', urls: [] }).success, false);
});
