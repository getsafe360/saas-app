import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  coverageOf,
  MAX_TEMPLATES,
  OTHER_TEMPLATE,
  pickAcrossTemplates,
  spread,
  summarizeCoverage,
  templateOf,
} from './coverage';
import type { SeoCrawlPage } from './facts';

const u = (path: string) => `https://example.com${path}`;

test('templateOf groups pages by kind and ignores language folders', () => {
  assert.equal(templateOf(u('/')), '/');
  assert.equal(templateOf(u('/about')), '/*');
  assert.equal(templateOf(u('/about/')), '/*');
  assert.equal(templateOf(u('/blog/hello')), '/blog/*');
  assert.equal(templateOf(u('/de/blog/hallo')), '/blog/*');
  assert.equal(templateOf(u('/de')), '/*');
  assert.equal(templateOf(u('/2024/05/post')), '/{year}/*');
  assert.equal(templateOf(u('/?p=12')), '/?*');
  assert.equal(templateOf('not a url'), OTHER_TEMPLATE);
});

test('coverageOf counts kinds largest first and folds the smallest into one group', () => {
  const urls = [
    ...Array.from({ length: 5 }, (_, i) => u(`/blog/p${i}`)),
    ...Array.from({ length: 2 }, (_, i) => u(`/shop/p${i}`)),
    ...Array.from({ length: MAX_TEMPLATES + 2 }, (_, i) => u(`/kind${i}/x`)),
  ];
  const coverage = coverageOf(urls);
  assert.equal(coverage.sitemapUrls, urls.length);
  assert.deepEqual(coverage.templates[0], { id: '/blog/*', urls: 5 });
  assert.equal(coverage.templates.length, MAX_TEMPLATES + 1);
  assert.equal(coverage.templates.at(-1)!.id, OTHER_TEMPLATE);
  assert.equal(coverage.templates.reduce((n, t) => n + t.urls, 0), urls.length);
});

test('spread picks evenly over the list, not just the first items', () => {
  assert.deepEqual(spread([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 2), [3, 8]);
  assert.deepEqual(spread([1, 2], 5), [1, 2]);
  assert.deepEqual(spread([1, 2, 3], 0), []);
});

test('every kind is sampled once before any kind twice, so early blog posts do not use up the sample', () => {
  const urls = [
    ...Array.from({ length: 50 }, (_, i) => u(`/blog/p${i}`)),
    ...Array.from({ length: 20 }, (_, i) => u(`/product/p${i}`)),
    u('/about'),
    u('/contact'),
  ];
  const picked = pickAcrossTemplates(urls, 9);
  assert.equal(picked.length, 9);
  const kinds = new Set(picked.map(templateOf));
  assert.deepEqual([...kinds].sort(), ['/*', '/blog/*', '/product/*']);
  // Not the first blog posts: spread across the 50.
  assert.ok(picked.filter((p) => p.includes('/blog/')).some((p) => !/\/blog\/p[0-3]$/.test(p)));
});

test('a small site yields all its pages and never more than asked', () => {
  const urls = [u('/a'), u('/b'), u('/blog/c')];
  assert.equal(pickAcrossTemplates(urls, 10).length, 3);
  assert.equal(pickAcrossTemplates(urls, 2).length, 2);
});

const page = (path: string, over: Partial<SeoCrawlPage> = {}): SeoCrawlPage =>
  ({
    url: u(path),
    title: 'A title',
    description: 'A description',
    h1: ['Heading'],
    schema: { types: ['WebPage'], invalidBlocks: 0, businessTypes: [], articles: [] },
    isHome: path === '/',
    ...over,
  }) as SeoCrawlPage;

test('the summary shows checked pages, found problems and a rough estimate only when enough were checked', () => {
  const pages = [
    page('/'),
    page('/blog/a', { description: '' }),
    page('/blog/b', { description: '' }),
    page('/blog/c', { description: '' }),
    page('/blog/d'),
    page('/shop/a', { title: '' }),
  ];
  const summary = summarizeCoverage({
    pages,
    coverage: { sitemapUrls: 101, templates: [{ id: '/blog/*', urls: 100 }, { id: '/shop/*', urls: 40 }, { id: '/', urls: 1 }] },
  });
  const blog = summary.templates.find((t) => t.id === '/blog/*')!;
  assert.equal(blog.urls, 100);
  assert.equal(blog.checked, 4);
  assert.deepEqual(blog.missingDescription, { found: 3, estimate: 75 });
  const shop = summary.templates.find((t) => t.id === '/shop/*')!;
  assert.deepEqual(shop.missingTitle, { found: 1, estimate: null });
  const home = summary.templates.find((t) => t.id === '/')!;
  assert.equal(home.missingTitle.estimate, null);
  assert.equal(summary.sitemapUrls, 101);
});

test('a crawl without coverage still summarises the pages it has', () => {
  const summary = summarizeCoverage({ pages: [page('/'), page('/about')], coverage: undefined });
  assert.deepEqual(summary.templates.map((t) => [t.id, t.urls, t.checked]), [['/', 1, 1], ['/*', 1, 1]]);
});
