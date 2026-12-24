import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupCandidates } from './cleanup';
import type { WordPressAuditResponse } from './audit-types';

const audit = (plugins: unknown[], themes: unknown[]) =>
  ({ plugins: { items: plugins }, themes: { items: themes } }) as unknown as WordPressAuditResponse;

const plugin = (slug: string, active: boolean, extra: Record<string, unknown> = {}) => ({
  slug,
  file: `${slug}/${slug}.php`,
  name: slug,
  version: '1.0',
  active,
  ...extra,
});

test('only inactive plugins are offered, never GetSafe 360 itself', () => {
  const found = cleanupCandidates(
    audit([plugin('akismet', true), plugin('hello-dolly', false), plugin('getsafe-360-ai', false)], []),
  );
  assert.deepEqual(found.plugins.map((p) => p.file), ['hello-dolly/hello-dolly.php']);
});

test('an unused plugin that does the same job as an active one is flagged', () => {
  const found = cleanupCandidates(audit([plugin('wordpress-seo', true), plugin('seo-by-rank-math', false), plugin('wp-rocket', false)], []));
  assert.equal(found.plugins.find((p) => p.name === 'seo-by-rank-math')?.duplicateOf, 'seo');
  assert.equal(found.plugins.find((p) => p.name === 'wp-rocket')?.duplicateOf, null);
});

test('older connectors without file names offer nothing', () => {
  const old = { slug: 'hello-dolly', version: '1', active: false, updateAvailable: null };
  assert.deepEqual(cleanupCandidates(audit([old], [])).plugins, []);
});

test('themes in use stay, and the newest default theme is kept as the fallback', () => {
  const theme = (slug: string, inUse: boolean) => ({ slug, name: slug, version: '1', inUse, fallback: slug.startsWith('twenty') });
  const found = cleanupCandidates(
    audit([], [theme('custom', true), theme('twentytwentythree', false), theme('twentytwentyfive', false), theme('old-shop', false)]),
  );
  assert.equal(found.fallbackTheme, 'twentytwentyfive');
  assert.deepEqual(found.themes.map((t) => t.slug).sort(), ['old-shop', 'twentytwentythree']);
});

test('when the site already runs a default theme, no extra fallback is held back', () => {
  const theme = (slug: string, inUse: boolean) => ({ slug, name: slug, version: '1', inUse, fallback: slug.startsWith('twenty') });
  const found = cleanupCandidates(audit([], [theme('twentytwentyfive', true), theme('twentytwentyfour', false)]));
  assert.equal(found.fallbackTheme, null);
  assert.deepEqual(found.themes.map((t) => t.slug), ['twentytwentyfour']);
});
