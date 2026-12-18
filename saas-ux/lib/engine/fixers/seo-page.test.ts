import assert from 'node:assert/strict';
import test from 'node:test';

import { parseRollbackRequest } from '@/lib/wordpress/rollback';
import type { WordPressPlannedAction } from '@/lib/wordpress/types';
import { AUTOMATIC_FIXER_IDS } from './catalog';
import { conditionalGetFixer, metaFallbackFixer, articleSignalsFixer, canonicalFixer, h1FallbackFixer, pageLanguageFixer, schemaRepairFixer, singleH1Fixer, sitemapFixer, socialTagsFixer } from './wordpress/seo-page';

const planned = (template: NonNullable<ReturnType<typeof socialTagsFixer.plan>>): WordPressPlannedAction =>
  ({ id: 'run-1', ...template } as unknown as WordPressPlannedAction);
const html = (body: string) => async () => new Response(`<html><head>${body}</head><body></body></html>`, { status: 200 });

test('social tags: planned for either finding, free and low-risk, verified on the home page', async () => {
  assert.equal(socialTagsFixer.plan([{ id: 'seo-h1-missing' }]), null);
  const plan = socialTagsFixer.plan([{ id: 'seo-og-missing' }], { seo: { socialImage: false } as never })!;
  assert.deepEqual(plan.payload, { enabled: true });
  assert.equal(plan.risk, 'low');
  assert.match(plan.description, /no logo or icon/);
  assert.ok(socialTagsFixer.plan([{ id: 'seo-social-tags' }]));
  assert.deepEqual(socialTagsFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_social_tags', payload: { enabled: true } });

  const ok = await socialTagsFixer.verify({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl: html('<meta property="og:title" content="A"><meta name="twitter:card" content="summary">') as never });
  assert.equal(ok.success, true);
  const missing = await socialTagsFixer.verify({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl: html('<title>A</title>') as never });
  assert.equal(missing.success, false);
});

const THEME_CSS = 'h2.gs360-h1{font-size:2em}h2.gs360-h1{font-size:clamp(2rem,4vw,3rem)}@media (max-width: 600px){.entry-content h2.gs360-h1{font-size:1.75rem}}';

test("single H1: keeps the look with the theme's own H1 rules, otherwise waits for the user; verified by counting H1s", async () => {
  assert.equal(singleH1Fixer.plan([{ id: 'seo-og-missing' }]), null);
  const kept = singleH1Fixer.plan([{ id: 'seo-h1-multiple' }], { headingCss: { css: THEME_CSS, themeRules: 2 } })!;
  assert.equal(kept.risk, 'low');
  assert.equal(kept.requiresApproval, false);
  assert.deepEqual(kept.payload, { enabled: true, css: THEME_CSS });
  for (const headingCss of [null, { css: 'h2.gs360-h1{font-size:2em}', themeRules: 0 }]) {
    const unread = singleH1Fixer.plan([{ id: 'seo-h1-multiple' }], { headingCss })!;
    assert.equal(unread.risk, 'medium', 'no theme rules: the look may change');
    assert.equal(unread.requiresApproval, true);
  }

  assert.equal(singleH1Fixer.toConnectorRequest(planned({ ...kept, payload: { enabled: true, css: 'h2.gs360-h1{}</style><script>alert(1)</script>' } })), null, 'cannot close the style element');
  assert.equal(singleH1Fixer.toConnectorRequest(planned({ ...kept, payload: { enabled: true, css: '@import url(https://evil.example/x.css);h2.gs360-h1{}' } })), null);
  assert.deepEqual(singleH1Fixer.toConnectorRequest(planned(kept))?.payload, { enabled: true, css: THEME_CSS });

  const one = await singleH1Fixer.verify({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(kept), fetchImpl: (async () => new Response('<html><body><h1>A</h1><h2 class="gs360-h1">B</h2></body></html>')) as never });
  assert.equal(one.success, true);
  const three = await singleH1Fixer.verify({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(kept), fetchImpl: (async () => new Response('<html><body><h1>A</h1><h1>B</h1><h1>C</h1></body></html>')) as never });
  assert.equal(three.success, false);
});

test('both are automatic fixes, and their undo requests parse strictly', () => {
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-social-tags') && AUTOMATIC_FIXER_IDS.has('seo-single-h1'));
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_social_tags', payload: { enabled: false } })?.payload, { enabled: false });
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_social_tags', payload: { enabled: 'no' } }), null);
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_heading_fix', payload: { enabled: false, css: '' } })?.payload, { enabled: false, css: '' });
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_heading_fix', payload: { enabled: true, css: 'body{display:none}' } }), null, 'only rules for the demoted headings');
});

// ---- Page schema (connector 1.15) ----
import { pageSchemaFixer } from './wordpress/seo-page';
import { evaluateSeoGeo } from '../seo/report';

const crawlPage = (path: string, types: string[], isHome = false) =>
  ({ url: `https://a.de${path}`, isHome, schema: { types, invalidBlocks: 0, businessTypes: [], articles: [] } }) as never;

test('page schema: planned from the crawled inner pages that have none, free and low-risk, undone by the inverse', () => {
  assert.equal(pageSchemaFixer.plan([{ id: 'seo-h1-missing' }]), null);
  const crawl = { pages: [crawlPage('/', [], true), crawlPage('/a', []), crawlPage('/b', ['Article']), crawlPage('/c', []), crawlPage('/d', []), crawlPage('/e', [])] } as never;
  const plan = pageSchemaFixer.plan([{ id: 'seo-page-schema' }], { crawl, seo: { seoPlugin: null, woocommerce: false } as never })!;
  assert.equal(plan.risk, 'low');
  assert.equal(plan.requiresApproval, false);
  assert.deepEqual(plan.requiredCapabilities, ['pageSchema']);
  assert.deepEqual((plan.payload as { sample: string[] }).sample, ['https://a.de/a', 'https://a.de/c', 'https://a.de/d'], 'a sample of three pages that had none, never the home page');
  assert.doesNotMatch(plan.description, /WooCommerce/);
  assert.match(pageSchemaFixer.plan([{ id: 'seo-page-schema' }], { crawl, seo: { seoPlugin: null, woocommerce: true } as never })!.description, /WooCommerce/);
  assert.deepEqual(pageSchemaFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_page_schema', payload: { enabled: true } });
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_page_schema', payload: { enabled: false } })?.payload, { enabled: false });
  assert.equal(parseRollbackRequest({ id: 'r', type: 'set_page_schema', payload: {} }), null);
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-page-schema'));
});

test('page schema: not planned when an SEO plugin writes the schema, or no page lacked it', () => {
  const crawl = { pages: [crawlPage('/', [], true), crawlPage('/a', [])] } as never;
  assert.equal(pageSchemaFixer.plan([{ id: 'seo-page-schema' }], { crawl, seo: { seoPlugin: 'yoast' } as never }), null);
  assert.equal(pageSchemaFixer.plan([{ id: 'seo-page-schema' }], { crawl: { pages: [crawlPage('/', [], true), crawlPage('/a', ['WebPage'])] } as never }), null);
});

test('page schema: verified on the sampled pages only, which must publish valid JSON-LD', async () => {
  const crawl = { pages: [crawlPage('/', [], true), crawlPage('/a', [])] } as never;
  const plan = pageSchemaFixer.plan([{ id: 'seo-page-schema' }], { crawl })!;
  const ld = '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage","name":"A"}]}</script>';
  const verify = (body: string, siteUrl = 'https://a.de/') =>
    pageSchemaFixer.verify({ siteUrl, tokenHash: 'x', action: planned(plan), fetchImpl: html(body) as never });
  assert.equal((await verify(ld)).success, true);
  assert.equal((await verify('<title>A</title>')).success, false, 'no markup yet (a cache may serve the old page)');
  assert.equal((await verify('<script type="application/ld+json">{broken</script>')).success, false, 'invalid JSON does not count');
  assert.equal((await verify(ld, 'https://other.example/')).success, false, 'a sampled page of another site is never fetched');
});

test('page schema: the measured finding names the inner pages without structured data', () => {
  const findingFor = (pages: unknown[]) =>
    evaluateSeoGeo({ origin: 'https://a.de', checkedAt: '2026-12-13T00:00:00Z', robots: { status: 'missing', text: null }, llms: { status: 'missing', text: null }, sitemap: { status: 'missing', url: null, urlCount: 0, listedInRobots: false, hasLastmod: false }, pages, pageErrors: 0 } as never)
      .findings.find((f) => f.id === 'seo-page-schema');
  const warn = findingFor([crawlPage('/', [], true), crawlPage('/a', []), crawlPage('/b', ['Article'])])!;
  assert.equal(warn.status, 'warn');
  assert.equal(warn.fix?.fixerId, 'seo-page-schema');
  assert.equal(findingFor([crawlPage('/', [], true), crawlPage('/b', ['Article'])])!.status, 'pass');
  assert.equal(findingFor([crawlPage('/', [], true)])!.status, 'not-applicable');
});

test('canonical: planned for either finding, left to an SEO plugin, verified on the pages that had none', async () => {
  assert.equal(canonicalFixer.plan([{ id: 'seo-h1-missing' }]), null);
  assert.equal(canonicalFixer.plan([{ id: 'seo-page-canonicals' }], { seo: { seoPlugin: 'Yoast SEO' } as never }), null);
  const plan = canonicalFixer.plan([{ id: 'seo-canonical-missing' }])!;
  assert.deepEqual(plan.payload, { enabled: true, sample: [] });
  assert.deepEqual(plan.requiredCapabilities, ['canonical']);
  assert.equal(plan.risk, 'low');
  assert.deepEqual(canonicalFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_canonical', payload: { enabled: true } });

  const ok = await canonicalFixer.verify({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl: html('<link rel="canonical" href="https://a.de/">') as never });
  assert.equal(ok.success, true);
  const missing = await canonicalFixer.verify({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl: html('<title>A</title>') as never });
  assert.equal(missing.success, false);
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-canonical'));
});

test('sitemap: planned for either finding, left to an SEO plugin, verified by the sitemap and robots.txt', async () => {
  assert.equal(sitemapFixer.plan([{ id: 'seo-h1-missing' }]), null);
  assert.equal(sitemapFixer.plan([{ id: 'seo-xml-sitemap' }], { seo: { seoPlugin: 'yoast' } as never }), null);
  const plan = sitemapFixer.plan([{ id: 'seo-sitemap-in-robots' }], { seo: { seoPlugin: null, robotsFile: true } as never })!;
  assert.deepEqual(plan.payload, { enabled: true });
  assert.deepEqual(plan.requiredCapabilities, ['sitemap']);
  assert.match(plan.description, /robots\.txt file exists/);
  assert.deepEqual(sitemapFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_sitemap', payload: { enabled: true } });
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-sitemap'));

  const site = (map: string, robots: string) => (async (url: string) =>
    new URL(url).pathname === '/robots.txt' ? new Response(robots) : new URL(url).pathname === '/wp-sitemap.xml' ? new Response(map, { status: map ? 200 : 404 }) : new Response('', { status: 404 })) as never;
  const ctx = (fetchImpl: never) => ({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl });
  const ok = await sitemapFixer.verify(ctx(site('<?xml version="1.0"?><sitemapindex></sitemapindex>', 'User-agent: *\nSitemap: https://a.de/wp-sitemap.xml')));
  assert.equal(ok.success, true);
  assert.equal((await sitemapFixer.verify(ctx(site('', 'Sitemap: https://a.de/wp-sitemap.xml')))).success, false);
  assert.equal((await sitemapFixer.verify(ctx(site('<urlset></urlset>', 'User-agent: *')))).success, false);
});

test('article signals: planned from the crawl, left to an SEO plugin, stale content gets no fix, verified per page', async () => {
  const page = (url: string, extra: Record<string, unknown>) => ({ url, hasAuthor: false, modifiedAt: null, schema: { articles: [] }, ...extra });
  const crawl = { pages: [page('https://a.de/post/', { schema: { articles: [{}] } }), page('https://a.de/', { modifiedAt: '2026-01-01' })] } as never;
  assert.equal(articleSignalsFixer.plan([{ id: 'seo-h1-missing' }], { crawl }), null);
  assert.equal(articleSignalsFixer.plan([{ id: 'geo-author-signals' }], { crawl, seo: { seoPlugin: 'yoast' } as never }), null);
  assert.equal(articleSignalsFixer.plan([{ id: 'geo-author-signals' }]), null);
  const plan = articleSignalsFixer.plan([{ id: 'geo-author-signals' }, { id: 'geo-content-freshness' }], { crawl })!;
  assert.deepEqual(plan.payload, { enabled: true, sample: [{ url: 'https://a.de/post/', kind: 'author' }, { url: 'https://a.de/post/', kind: 'dates' }] });
  assert.deepEqual(plan.requiredCapabilities, ['articleSignals']);
  assert.deepEqual(articleSignalsFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_article_signals', payload: { enabled: true } });
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-article-signals'));

  const good = '<meta name="author" content="Ana Ruiz"><meta property="article:modified_time" content="2026-05-01T10:00:00+00:00">';
  const ctx = (fetchImpl: never) => ({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl });
  assert.equal((await articleSignalsFixer.verify(ctx(html(good) as never))).success, true);
  const noAuthor = await articleSignalsFixer.verify(ctx(html('<meta property="article:modified_time" content="2026-05-01T10:00:00+00:00">') as never));
  assert.equal(noAuthor.success, false);
  assert.equal((await articleSignalsFixer.verify(ctx(html('<title>A</title>') as never))).success, false);
});

test('main heading: planned for either finding, sampled from pages without an H1, verified by counting H1s', async () => {
  assert.equal(h1FallbackFixer.plan([{ id: 'seo-h1-multiple' }]), null);
  const crawl = { pages: [{ url: 'https://a.de/x/', h1: [] }, { url: 'https://a.de/y/', h1: ['Y'] }] } as never;
  const plan = h1FallbackFixer.plan([{ id: 'seo-page-h1' }], { crawl })!;
  assert.deepEqual(plan.payload, { enabled: true, sample: ['https://a.de/x/'] });
  assert.deepEqual(plan.requiredCapabilities, ['h1Fallback']);
  assert.deepEqual(h1FallbackFixer.plan([{ id: 'seo-h1-missing' }])!.payload, { enabled: true, sample: [] });
  assert.deepEqual(h1FallbackFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_h1_fallback', payload: { enabled: true } });
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-h1-fallback'));

  const ctx = (fetchImpl: never) => ({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl });
  const page = (body: string) => (async () => new Response(`<html><head></head><body>${body}</body></html>`)) as never;
  assert.equal((await h1FallbackFixer.verify(ctx(page('<h1>About</h1>')))).success, true);
  assert.equal((await h1FallbackFixer.verify(ctx(page('<p>none</p>')))).success, false);
  assert.equal((await h1FallbackFixer.verify(ctx(page('<h1>A</h1><h1>B</h1>')))).success, false);
});

test('schema repair: planned from pages with broken blocks, verified by counting invalid blocks', async () => {
  assert.equal(schemaRepairFixer.plan([{ id: 'seo-h1-missing' }]), null);
  const crawl = { pages: [{ url: 'https://a.de/x/', schema: { invalidBlocks: 1 } }, { url: 'https://a.de/y/', schema: { invalidBlocks: 0 } }] } as never;
  assert.equal(schemaRepairFixer.plan([{ id: 'seo-schema-invalid' }]), null, 'no crawl, no sample');
  const plan = schemaRepairFixer.plan([{ id: 'seo-schema-invalid' }], { crawl })!;
  assert.deepEqual(plan.payload, { enabled: true, sample: ['https://a.de/x/'] });
  assert.deepEqual(plan.requiredCapabilities, ['schemaRepair']);
  assert.deepEqual(schemaRepairFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_schema_repair', payload: { enabled: true } });
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-schema-repair'));

  const ctx = (fetchImpl: never) => ({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl });
  const ld = (body: string) => html(`<script type="application/ld+json">${body}</script>`) as never;
  assert.equal((await schemaRepairFixer.verify(ctx(ld('{"@type":"Organization"}')))).success, true);
  assert.equal((await schemaRepairFixer.verify(ctx(ld('{"@type":"Organization",}')))).success, false);
});

test('page language: planned for the finding, verified by the home page lang attribute', async () => {
  assert.equal(pageLanguageFixer.plan([{ id: 'seo-h1-missing' }]), null);
  const plan = pageLanguageFixer.plan([{ id: 'a11y-lang-missing' }])!;
  assert.deepEqual(plan.requiredCapabilities, ['pageLanguage']);
  assert.deepEqual(pageLanguageFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_page_language', payload: { enabled: true } });
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-page-language'));

  const ctx = (fetchImpl: never) => ({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl });
  const doc = (tag: string) => ({ ok: true, status: 200, text: async () => `<!doctype html>${tag}<head><title>x</title></head><body></body></html>` }) as never;
  assert.equal((await pageLanguageFixer.verify(ctx((async () => doc('<html lang="de-DE">')) as never))).success, true);
  assert.equal((await pageLanguageFixer.verify(ctx((async () => doc('<html>')) as never))).success, false);
});

test('crawler revalidation: planned for the cache finding, verified by the home page headers', async () => {
  assert.equal(conditionalGetFixer.plan([{ id: 'seo-h1-missing' }]), null);
  const plan = conditionalGetFixer.plan([{ id: 'perf-no-cache-header' }])!;
  assert.deepEqual(plan.requiredCapabilities, ['conditionalGet']);
  assert.deepEqual(conditionalGetFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_conditional_get', payload: { enabled: true } });
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-conditional-get'));

  const ctx = (fetchImpl: never) => ({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl });
  const page = (headers: Record<string, string>) => ({ ok: true, status: 200, headers: new Headers(headers), text: async () => '' }) as never;
  const both = { 'last-modified': 'Mon, 14 Dec 2026 10:00:00 GMT', 'cache-control': 'max-age=0, must-revalidate' };
  assert.equal((await conditionalGetFixer.verify(ctx((async () => page(both)) as never))).success, true);
  assert.equal((await conditionalGetFixer.verify(ctx((async () => page({ 'cache-control': 'no-cache' })) as never))).success, false);
});

test('fallback description: planned for either finding, verified by the home page description', async () => {
  assert.equal(metaFallbackFixer.plan([{ id: 'seo-h1-missing' }]), null);
  for (const id of ['seo-meta-desc-missing', 'seo-page-descriptions']) assert.ok(metaFallbackFixer.plan([{ id }]));
  const plan = metaFallbackFixer.plan([{ id: 'seo-meta-desc-missing' }])!;
  assert.deepEqual(plan.requiredCapabilities, ['metaFallback']);
  assert.deepEqual(metaFallbackFixer.toConnectorRequest(planned(plan)), { id: 'run-1', type: 'set_meta_fallback', payload: { enabled: true } });
  assert.ok(AUTOMATIC_FIXER_IDS.has('seo-meta-fallback'));

  const ctx = (fetchImpl: never) => ({ siteUrl: 'https://a.de/', tokenHash: 'x', action: planned(plan), fetchImpl });
  const doc = (head: string) => ({ ok: true, status: 200, text: async () => `<!doctype html><html lang="en"><head><title>x</title>${head}</head><body></body></html>` }) as never;
  const withDescription = '<meta name="description" content="A page about natural medicine therapies and how they can help you every day.">';
  assert.equal((await metaFallbackFixer.verify(ctx((async () => doc(withDescription)) as never))).success, true);
  assert.equal((await metaFallbackFixer.verify(ctx((async () => doc('')) as never))).success, false);
});
