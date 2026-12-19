// lib/engine/fixers/wordpress/seo-page.ts
//
// Page SEO fixes through the connector (1.13). Both are per page, decided on
// the page as WordPress renders it, so nothing written for one page reaches
// another:
//  - social tags: every page gets the Open Graph / Twitter tags it lacks, from
//    its own title, description, address and image; tags already there stay.
//  - single H1: each page keeps its first H1 and shows later ones as H2s with
//    the theme's own H1 CSS rewritten for them (media queries included). The database is not touched.
// Each action returns its inverse, so both can be undone.

import { parseSeoPage } from '@/lib/engine/seo/page';
import type { WordPressHeadingFixPayload } from '@/lib/wordpress/types';
import { cleanHeadingCss } from '@/lib/wordpress/rollback';
import { renderShareCard, shareCardParams } from '@/lib/seo/share-card';
import { type ConnectorFixer, type FixerVerifyContext, type VerificationCheck, verificationResult } from '../types';

const USER_AGENT = 'GetSafe360-WordPressVerifier/1.0';

export const SOCIAL_TAGS_FIXER_ID = 'seo-social-tags';
export const SINGLE_H1_FIXER_ID = 'seo-single-h1';
export const PAGE_SCHEMA_FIXER_ID = 'seo-page-schema';
export const CANONICAL_FIXER_ID = 'seo-canonical';
export const SITEMAP_FIXER_ID = 'seo-sitemap';
export const ARTICLE_SIGNALS_FIXER_ID = 'seo-article-signals';
export const H1_FALLBACK_FIXER_ID = 'seo-h1-fallback';
export const SCHEMA_REPAIR_FIXER_ID = 'seo-schema-repair';
export const PAGE_LANGUAGE_FIXER_ID = 'seo-page-language';
export const CONDITIONAL_GET_FIXER_ID = 'seo-conditional-get';
export const META_FALLBACK_FIXER_ID = 'seo-meta-fallback';
export const TITLE_FALLBACK_FIXER_ID = 'seo-title-fallback';
export const VIEWPORT_FIXER_ID = 'seo-viewport';
export const HREFLANG_DEFAULT_FIXER_ID = 'seo-hreflang-default';
export const FAVICON_FIXER_ID = 'seo-favicon';
export const CRAWL_TRAPS_FIXER_ID = 'seo-crawl-traps';

/** Findings the social tags fix resolves: the page scan's and the measured crawl's. */
export const SOCIAL_TAG_FINDINGS = new Set(['seo-og-missing', 'seo-social-tags']);
export const PAGE_SCHEMA_FINDINGS = new Set(['seo-page-schema']);
/** The crawl's finding (several pages) and the page scan's (one page). */
export const CANONICAL_FINDINGS = new Set(['seo-page-canonicals', 'seo-canonical-missing']);
/** No sitemap found, or one that robots.txt does not name. */
export const SITEMAP_FINDINGS = new Set(['seo-xml-sitemap', 'seo-sitemap-in-robots']);
export const ARTICLE_SIGNAL_FINDINGS = new Set(['geo-author-signals', 'geo-content-freshness']);
export const SCHEMA_REPAIR_FINDINGS = new Set(['seo-schema-invalid']);
export const MISSING_H1_FINDINGS = new Set(['seo-h1-missing', 'seo-page-h1']);
export const MULTIPLE_H1_FINDINGS = new Set(['seo-h1-multiple']);

async function homePage(context: FixerVerifyContext): Promise<string> {
  const url = new URL('/', context.siteUrl);
  url.searchParams.set('gs360_verify', String(Date.now()));
  const response = await (context.fetchImpl ?? fetch)(url.toString(), {
    redirect: 'follow',
    cache: 'no-store',
    headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
  });
  if (!response.ok) throw new Error(`The home page answered ${response.status}.`);
  return response.text();
}

function failed(name: string, error: unknown, fallback: string): VerificationCheck {
  return { name, ok: false, detail: error instanceof Error ? error.message : fallback };
}

/** The home page's og:image must be an address that answers with an image. */
async function shareImageCheck(context: FixerVerifyContext, html: string): Promise<VerificationCheck> {
  const match = html.match(/<meta\b[^>]*property\s*=\s*["']og:image["'][^>]*>/i)?.[0] ?? '';
  const src = match.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1];
  if (!src) return { name: 'og:image', ok: false, detail: 'og:image is not on the home page yet. A page cache may still serve the old page.' };
  try {
    const response = await (context.fetchImpl ?? fetch)(new URL(src, context.siteUrl).toString(), {
      redirect: 'follow',
      cache: 'no-store',
      headers: { Accept: 'image/*', 'User-Agent': USER_AGENT },
    });
    await response.body?.cancel().catch(() => undefined);
    const ok = response.ok && (response.headers.get('content-type') ?? '').toLowerCase().startsWith('image/');
    return { name: 'og:image', ok, detail: ok ? 'The share image loads.' : `The share image answered ${response.status}.` };
  } catch (error) {
    return failed('og:image', error, 'The share image could not be loaded.');
  }
}

export const socialTagsFixer: ConnectorFixer = {
  id: SOCIAL_TAGS_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => SOCIAL_TAG_FINDINGS.has(finding.id))) return null;
    const noImage = context?.seo?.socialImage === false;
    // Connector 1.15 reports its `brand`: the card is drawn for sites that have none yet.
    const seo = context?.seo;
    const card = seo?.brand && seo.shareImage === false ? shareCardParams(seo.brand, context?.siteUrl ?? seo.brand.name) : null;
    return {
      type: 'set_social_tags',
      title: 'Add social sharing tags to every page',
      description:
        'Each page gets the Open Graph and Twitter tags it is missing, from its own title, description, address and image (featured image, else the site logo or icon). Tags already there are kept. Undo removes them.' +
        (card
          ? ' Pages without a featured image share with a card showing the site name, tagline and logo, added to your Media Library. Undo removes the card.'
          : noImage ? ' The site has no logo or icon yet: add one so shares show a picture.' : ''),
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['socialTags'],
      verification: {
        kind: 'api',
        expectation: 'The home page carries og:title and twitter:card.',
        assertions: ['og:title', 'twitter:card'],
      },
      // The plan keeps only what the card is drawn from; the picture is rendered just before sending.
      payload: card ? { enabled: true, card } : { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_social_tags', payload: { enabled: action.payload.enabled !== false } };
  },

  async prepareRequest(request, action) {
    const card = action.payload.card as Parameters<typeof renderShareCard>[0] | undefined;
    if (!card || request.type !== 'set_social_tags') return request;
    return { ...request, payload: { ...request.payload, shareImage: await renderShareCard(card) } };
  },

  async verify(context) {
    try {
      const html = await homePage(context);
      const page = parseSeoPage(html, context.siteUrl);
      const twitter = /<meta\b[^>]*name\s*=\s*["']twitter:card["']/i.test(html);
      const checks: VerificationCheck[] = [
        { name: 'og:title', ok: Boolean(page.og.title), detail: page.og.title ? 'The home page has og:title.' : 'og:title is not on the home page yet. A page cache may still serve the old page.' },
        { name: 'twitter:card', ok: twitter, detail: twitter ? 'The home page has twitter:card.' : 'twitter:card is not on the home page yet.' },
      ];
      // A card was added: the home page must point at a picture that loads.
      if (context.action.payload.card) checks.push(await shareImageCheck(context, html));
      return verificationResult(checks);
    } catch (error) {
      return verificationResult([failed('social:fetch', error, 'Could not reach the home page.')]);
    }
  },
};

/** Pages the check looks at after the fix: crawled pages that had no structured data. */
const SAMPLE_PAGES = 3;

/**
 * Structured data for every post, page and product (connector 1.15). The connector
 * builds it from WordPress's own data as each page loads, so one switch covers the
 * whole site, however many pages it has. It plans only without an SEO plugin, which
 * writes its own markup, and is checked on a sample of the pages that had none.
 */
export const pageSchemaFixer: ConnectorFixer = {
  id: PAGE_SCHEMA_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => PAGE_SCHEMA_FINDINGS.has(finding.id))) return null;
    // An SEO plugin writes page schema itself and a second copy would be a duplicate: the finding stays guided.
    if (context?.seo?.seoPlugin) return null;
    const sample = (context?.crawl?.pages ?? [])
      .filter((page) => !page.isHome && page.schema.types.length === 0)
      .slice(0, SAMPLE_PAGES)
      .map((page) => page.url);
    if (sample.length === 0) return null;
    const shop = context?.seo?.woocommerce === true;
    return {
      type: 'set_page_schema',
      title: 'Add structured data to every page',
      description:
        'Posts get article markup, pages get page markup, and every page gets breadcrumbs' +
        (shop ? ', and your WooCommerce products get price, stock and rating' : '') +
        '. It is built from your content as each page loads, so it covers the whole site at once; markup a page already has is left alone. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['pageSchema'],
      verification: {
        kind: 'api',
        expectation: 'Pages that had no structured data now publish valid JSON-LD.',
        assertions: ['application/ld+json'],
      },
      payload: { enabled: true, sample },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_page_schema', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const sample = Array.isArray(context.action.payload.sample) ? (context.action.payload.sample as unknown[]).filter((url): url is string => typeof url === 'string') : [];
    if (sample.length === 0) return verificationResult([{ name: 'schema:sample', ok: false, detail: 'No page was named to check.' }]);
    const siteHost = new URL(context.siteUrl).host;
    const checks: VerificationCheck[] = [];
    for (const raw of sample) {
      try {
        const url = new URL(raw);
        // Only pages of this site: the sample came from a crawl, but the plan is stored and sent back.
        if (url.host !== siteHost) {
          checks.push({ name: `schema:${raw}`, ok: false, detail: 'That page is not part of this site.' });
          continue;
        }
        url.searchParams.set('gs360_verify', String(Date.now()));
        const response = await (context.fetchImpl ?? fetch)(url.toString(), {
          redirect: 'follow',
          cache: 'no-store',
          headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
        });
        if (!response.ok) throw new Error(`The page answered ${response.status}.`);
        const page = parseSeoPage(await response.text(), raw);
        const ok = page.schema.types.length > 0 && page.schema.invalidBlocks === 0;
        checks.push({
          name: `schema:${url.pathname}`,
          ok,
          detail: ok
            ? `${url.pathname} publishes ${page.schema.types.join(', ')}.`
            : page.schema.invalidBlocks > 0
              ? `${url.pathname} has structured data that is not valid JSON.`
              : `${url.pathname} still has no structured data. A page cache may still serve the old page.`,
        });
      } catch (error) {
        checks.push(failed(`schema:${raw}`, error, 'Could not reach the page.'));
      }
    }
    return verificationResult(checks);
  },
};

/**
 * A canonical address on every page that has none (connector 1.21): the home page,
 * archives, category and author pages, and the pages of a list. A tag WordPress, the
 * theme or an SEO plugin already prints is never replaced, and with an SEO plugin
 * active the finding stays guided, since that plugin owns the tag.
 */
export const canonicalFixer: ConnectorFixer = {
  id: CANONICAL_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => CANONICAL_FINDINGS.has(finding.id))) return null;
    if (context?.seo?.seoPlugin) return null;
    const sample = (context?.crawl?.pages ?? [])
      .filter((page) => !page.canonical)
      .slice(0, SAMPLE_PAGES)
      .map((page) => page.url);
    return {
      type: 'set_canonical',
      title: 'Add a canonical address to every page',
      description:
        'Pages without a canonical tag get one that points to themselves, so search engines count each page once however it is reached (tracking parameters, page numbers, other spellings). Tags already there are kept. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['canonical'],
      verification: {
        kind: 'api',
        expectation: 'Pages that had no canonical tag now publish one.',
        assertions: ['rel=canonical'],
      },
      payload: { enabled: true, sample },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_canonical', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const named = Array.isArray(context.action.payload.sample) ? (context.action.payload.sample as unknown[]).filter((url): url is string => typeof url === 'string') : [];
    const sample = named.length > 0 ? named : [new URL('/', context.siteUrl).toString()];
    const siteHost = new URL(context.siteUrl).host;
    const checks: VerificationCheck[] = [];
    for (const raw of sample) {
      try {
        const url = new URL(raw);
        if (url.host !== siteHost) {
          checks.push({ name: `canonical:${raw}`, ok: false, detail: 'That page is not part of this site.' });
          continue;
        }
        url.searchParams.set('gs360_verify', String(Date.now()));
        const response = await (context.fetchImpl ?? fetch)(url.toString(), {
          redirect: 'follow',
          cache: 'no-store',
          headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
        });
        if (!response.ok) throw new Error(`The page answered ${response.status}.`);
        const page = parseSeoPage(await response.text(), raw);
        checks.push({
          name: `canonical:${url.pathname}`,
          ok: Boolean(page.canonical),
          detail: page.canonical
            ? `${url.pathname} points to ${page.canonical}.`
            : `${url.pathname} still has no canonical tag. A page cache may still serve the old page.`,
        });
      } catch (error) {
        checks.push(failed(`canonical:${raw}`, error, 'Could not reach the page.'));
      }
    }
    return verificationResult(checks);
  },
};

/**
 * WordPress's own XML sitemap, kept on and named in robots.txt (connector 1.22). WordPress
 * publishes one at /wp-sitemap.xml unless a plugin or theme switches it off, and adds the
 * robots.txt line itself while it is on. With an SEO plugin active the plugin owns the
 * sitemap, so the finding stays guided.
 */
export const sitemapFixer: ConnectorFixer = {
  id: SITEMAP_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => SITEMAP_FINDINGS.has(finding.id))) return null;
    if (context?.seo?.seoPlugin) return null;
    const file = context?.seo?.robotsFile === true;
    return {
      type: 'set_sitemap',
      title: 'Keep the XML sitemap on and name it in robots.txt',
      description:
        "WordPress's own sitemap (/wp-sitemap.xml) is switched on even if a plugin or theme turned it off, and robots.txt names it so crawlers find it. Undo removes the switch." +
        (file ? ' A robots.txt file exists on the server: add the Sitemap line to it yourself.' : ''),
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['sitemap'],
      verification: {
        kind: 'api',
        expectation: 'The sitemap answers and robots.txt names it.',
        assertions: ['wp-sitemap.xml', 'Sitemap:'],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_sitemap', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const fetchImpl = context.fetchImpl ?? fetch;
    const get = async (path: string) => {
      const url = new URL(path, context.siteUrl);
      url.searchParams.set('gs360_verify', String(Date.now()));
      return fetchImpl(url.toString(), { redirect: 'follow', cache: 'no-store', headers: { Accept: '*/*', 'User-Agent': USER_AGENT } });
    };
    const checks: VerificationCheck[] = [];
    // robots.txt first: the sitemap address it names is the one to check (plain permalinks use ?sitemap=index).
    let named: string | null = null;
    try {
      const response = await get('/robots.txt');
      const text = response.ok ? await response.text() : '';
      named = text.match(/^\s*sitemap\s*:\s*(\S+)/im)?.[1] ?? null;
      checks.push({ name: 'robots.txt', ok: Boolean(named), detail: named ? 'robots.txt names the sitemap.' : 'robots.txt does not name the sitemap yet. A cache may still serve the old file, or a robots.txt file on the server needs the line added by hand.' });
    } catch (error) {
      checks.push(failed('robots.txt', error, 'Could not read robots.txt.'));
    }
    try {
      // Only an address on this site is fetched: robots.txt is another party's text.
      let target = '/wp-sitemap.xml';
      if (named) {
        const url = new URL(named, context.siteUrl);
        if (url.host === new URL(context.siteUrl).host) target = url.pathname + url.search;
      }
      const response = await get(target);
      const body = response.ok ? await response.text() : '';
      const ok = /<(sitemapindex|urlset)\b/i.test(body);
      checks.push({ name: 'sitemap', ok, detail: ok ? `The sitemap answers at ${target}.` : `${target} answered ${response.status} without a sitemap. A cache may still serve the old answer.` });
    } catch (error) {
      checks.push(failed('sitemap', error, 'Could not reach the sitemap.'));
    }
    return verificationResult(checks);
  },
};

/**
 * Author and dates in the head of posts and pages (connector 1.23): a `author` meta tag
 * from the author's public name (never a login name or an address), and the published and
 * last-changed times. Search and AI engines read them to judge who wrote a page and how
 * current it is. Tags already there stay; with an SEO plugin the finding stays guided.
 */
export const articleSignalsFixer: ConnectorFixer = {
  id: ARTICLE_SIGNALS_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => ARTICLE_SIGNAL_FINDINGS.has(finding.id))) return null;
    if (context?.seo?.seoPlugin) return null;
    const pages = context?.crawl?.pages ?? [];
    const authors = pages.filter((page) => page.schema.articles.length > 0 && !page.hasAuthor).map((page) => ({ url: page.url, kind: 'author' }));
    const dates = pages.filter((page) => !page.modifiedAt).map((page) => ({ url: page.url, kind: 'dates' }));
    const sample = [...authors.slice(0, SAMPLE_PAGES), ...dates.slice(0, SAMPLE_PAGES)];
    if (sample.length === 0) return null;
    return {
      type: 'set_article_signals',
      title: 'State the author and dates on posts and pages',
      description:
        "Posts get an author tag from the author's public name (a login name or email address is never published, so those posts stay without one), and posts and pages get the time they were published and last changed. Tags already there are kept. This states what is true; it does not make old content newer. Undo switches it off.",
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['articleSignals'],
      verification: {
        kind: 'api',
        expectation: 'Pages that lacked an author or dates now state them.',
        assertions: ['meta author', 'article:modified_time'],
      },
      payload: { enabled: true, sample },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_article_signals', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const raw = Array.isArray(context.action.payload.sample) ? (context.action.payload.sample as unknown[]) : [];
    const sample = raw.filter((item): item is { url: string; kind: string } => Boolean(item) && typeof (item as { url?: unknown }).url === 'string');
    if (sample.length === 0) return verificationResult([{ name: 'article:sample', ok: false, detail: 'No page was named to check.' }]);
    const siteHost = new URL(context.siteUrl).host;
    const checks: VerificationCheck[] = [];
    for (const { url: address, kind } of sample) {
      try {
        const url = new URL(address);
        if (url.host !== siteHost) {
          checks.push({ name: `article:${address}`, ok: false, detail: 'That page is not part of this site.' });
          continue;
        }
        url.searchParams.set('gs360_verify', String(Date.now()));
        const response = await (context.fetchImpl ?? fetch)(url.toString(), {
          redirect: 'follow',
          cache: 'no-store',
          headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
        });
        if (!response.ok) throw new Error(`The page answered ${response.status}.`);
        const page = parseSeoPage(await response.text(), address);
        const ok = kind === 'author' ? page.hasAuthor : Boolean(page.modifiedAt);
        checks.push({
          name: `article:${kind}:${url.pathname}`,
          ok,
          detail: ok
            ? kind === 'author' ? `${url.pathname} names its author.` : `${url.pathname} states when it was changed.`
            : kind === 'author'
              ? `${url.pathname} still names no author. Its author may only have a login name: give them a display name under Users → Profile. A page cache may also serve the old page.`
              : `${url.pathname} still states no date. A page cache may serve the old page.`,
        });
      } catch (error) {
        checks.push(failed(`article:${address}`, error, 'Could not reach the page.'));
      }
    }
    return verificationResult(checks);
  },
};

/**
 * A main heading for pages that have none (connector 1.24): the page title as an H1 that is
 * hidden from sight (the layout does not change), read by search engines and screen readers.
 * The visible title stays as the theme draws it. Pages that already have an H1 are untouched.
 */
export const h1FallbackFixer: ConnectorFixer = {
  id: H1_FALLBACK_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => MISSING_H1_FINDINGS.has(finding.id))) return null;
    const sample = (context?.crawl?.pages ?? [])
      .filter((page) => page.h1.length === 0)
      .slice(0, SAMPLE_PAGES)
      .map((page) => page.url);
    return {
      type: 'set_h1_fallback',
      title: 'Give every page a main heading',
      description:
        "Pages without an H1 get one with the page title. It is hidden from sight so the design does not change; search engines and screen readers read it. Pages that already have an H1 are left alone. Screen reader users may hear a title twice if your theme also shows it in a non-heading. Undo switches it off.",
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['h1Fallback'],
      verification: {
        kind: 'api',
        expectation: 'Pages that had no H1 now have exactly one.',
        assertions: ['<h1'],
      },
      payload: { enabled: true, sample },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_h1_fallback', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const named = Array.isArray(context.action.payload.sample) ? (context.action.payload.sample as unknown[]).filter((url): url is string => typeof url === 'string') : [];
    // A page scan has no crawl: check the page that was scanned (the home page).
    const sample = named.length > 0 ? named : [new URL('/', context.siteUrl).toString()];
    const siteHost = new URL(context.siteUrl).host;
    const checks: VerificationCheck[] = [];
    for (const address of sample) {
      try {
        const url = new URL(address);
        if (url.host !== siteHost) {
          checks.push({ name: `h1:${address}`, ok: false, detail: 'That page is not part of this site.' });
          continue;
        }
        url.searchParams.set('gs360_verify', String(Date.now()));
        const response = await (context.fetchImpl ?? fetch)(url.toString(), {
          redirect: 'follow',
          cache: 'no-store',
          headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
        });
        if (!response.ok) throw new Error(`The page answered ${response.status}.`);
        const page = parseSeoPage(await response.text(), address);
        const ok = page.h1.length === 1;
        checks.push({
          name: `h1:${url.pathname}`,
          ok,
          detail: ok ? `${url.pathname} has one H1.` : page.h1.length === 0 ? `${url.pathname} still has no H1. A page cache may serve the old page.` : `${url.pathname} has ${page.h1.length} H1 headings.`,
        });
      } catch (error) {
        checks.push(failed(`h1:${address}`, error, 'Could not reach the page.'));
      }
    }
    return verificationResult(checks);
  },
};

/**
 * Repairs structured data that is not valid JSON (connector 1.25), as the page is sent. It mends
 * the common mistakes: comment or CDATA wrappers, comments, trailing commas, raw line breaks inside
 * strings. The plugin or theme that writes the data is not changed, a block that cannot be repaired
 * is left as it was, and valid blocks are never touched. The check names the pages that still have
 * a broken block, since those need the writing plugin or theme fixed.
 */
export const schemaRepairFixer: ConnectorFixer = {
  id: SCHEMA_REPAIR_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => SCHEMA_REPAIR_FINDINGS.has(finding.id))) return null;
    const sample = (context?.crawl?.pages ?? [])
      .filter((page) => page.schema.invalidBlocks > 0)
      .slice(0, SAMPLE_PAGES)
      .map((page) => page.url);
    if (sample.length === 0) return null;
    return {
      type: 'set_schema_repair',
      title: 'Repair broken structured data',
      description:
        'Structured data that is not valid JSON, which search engines ignore, is repaired as the page is sent: trailing commas, comments and raw line breaks are mended and the data is kept. The plugin or theme that writes it is not changed, blocks that cannot be repaired stay as they were, and valid blocks are never touched. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['schemaRepair'],
      verification: {
        kind: 'api',
        expectation: 'The pages that had broken structured data now publish valid JSON-LD.',
        assertions: ['application/ld+json'],
      },
      payload: { enabled: true, sample },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_schema_repair', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const sample = Array.isArray(context.action.payload.sample) ? (context.action.payload.sample as unknown[]).filter((url): url is string => typeof url === 'string') : [];
    if (sample.length === 0) return verificationResult([{ name: 'schema:sample', ok: false, detail: 'No page was named to check.' }]);
    const siteHost = new URL(context.siteUrl).host;
    const checks: VerificationCheck[] = [];
    for (const address of sample) {
      try {
        const url = new URL(address);
        if (url.host !== siteHost) {
          checks.push({ name: `schema-repair:${address}`, ok: false, detail: 'That page is not part of this site.' });
          continue;
        }
        url.searchParams.set('gs360_verify', String(Date.now()));
        const response = await (context.fetchImpl ?? fetch)(url.toString(), {
          redirect: 'follow',
          cache: 'no-store',
          headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
        });
        if (!response.ok) throw new Error(`The page answered ${response.status}.`);
        const page = parseSeoPage(await response.text(), address);
        const ok = page.schema.invalidBlocks === 0;
        checks.push({
          name: `schema-repair:${url.pathname}`,
          ok,
          detail: ok
            ? `${url.pathname} now publishes valid structured data.`
            : `${url.pathname} still has ${page.schema.invalidBlocks} block(s) that cannot be repaired automatically. Check the plugin or theme that writes them with Google's Rich Results Test. A page cache may also serve the old page.`,
        });
      } catch (error) {
        checks.push(failed(`schema-repair:${address}`, error, 'Could not reach the page.'));
      }
    }
    return verificationResult(checks);
  },
};

/**
 * Gives pages whose <html> tag names no language the site's language (connector 1.27), which search
 * engines, translation tools and screen readers use to pick the page's language. Pages that already
 * name one are untouched. The check reads the home page's lang attribute.
 */
export const pageLanguageFixer: ConnectorFixer = {
  id: PAGE_LANGUAGE_FIXER_ID,
  executor: 'wp-connector',

  plan(findings) {
    if (!findings.some((finding) => finding.id === 'a11y-lang-missing')) return null;
    return {
      type: 'set_page_language',
      title: 'Tell browsers and search engines the page language',
      description:
        "Pages whose <html> tag names no language get the language set under Settings → General. Pages that already name one are left alone. Undo switches it off.",
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['pageLanguage'],
      verification: {
        kind: 'api',
        expectation: 'The home page now names its language in the <html> tag.',
        assertions: ['lang='],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_page_language', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const address = new URL('/', context.siteUrl);
    address.searchParams.set('gs360_verify', String(Date.now()));
    try {
      const response = await (context.fetchImpl ?? fetch)(address.toString(), {
        redirect: 'follow',
        cache: 'no-store',
        headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
      });
      if (!response.ok) throw new Error(`The page answered ${response.status}.`);
      const page = parseSeoPage(await response.text(), address.toString());
      return verificationResult([
        {
          name: 'page-language',
          ok: Boolean(page.lang),
          detail: page.lang ? `The home page names its language: ${page.lang}.` : 'The home page still names no language. A page cache may serve the old page.',
        },
      ]);
    } catch (error) {
      return verificationResult([failed('page-language', error, 'Could not reach the page.')]);
    }
  },
};

/**
 * Lets crawlers check for changes (connector 1.29): pages send Last-Modified and an explicit
 * revalidation rule, and a search or AI crawler that already has the current version gets a short
 * 304. Visitors always get the full page. Verified by reading the home page's headers.
 */
export const conditionalGetFixer: ConnectorFixer = {
  id: CONDITIONAL_GET_FIXER_ID,
  executor: 'wp-connector',

  plan(findings) {
    if (!findings.some((finding) => finding.id === 'perf-no-cache-header')) return null;
    return {
      type: 'set_conditional_get',
      title: 'Let crawlers skip pages that did not change',
      description:
        'Pages send a Last-Modified date and a Cache-Control rule. A search or AI crawler that already has the current version gets a short "not modified" answer instead of the whole page, so its visits go to pages that changed. Visitors always get the full page. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['conditionalGet'],
      verification: {
        kind: 'api',
        expectation: 'The home page now sends Last-Modified and Cache-Control.',
        assertions: ['last-modified', 'cache-control'],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_conditional_get', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const address = new URL('/', context.siteUrl);
    address.searchParams.set('gs360_verify', String(Date.now()));
    try {
      const response = await (context.fetchImpl ?? fetch)(address.toString(), {
        redirect: 'follow',
        cache: 'no-store',
        headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
      });
      if (!response.ok) throw new Error(`The page answered ${response.status}.`);
      const modified = response.headers.get('last-modified');
      const cache = response.headers.get('cache-control');
      return verificationResult([
        {
          name: 'last-modified',
          ok: Boolean(modified),
          detail: modified ? `The home page says when it last changed: ${modified}.` : 'The home page sends no Last-Modified. A cache in front of the site may be replacing the headers.',
        },
        {
          name: 'cache-control',
          ok: Boolean(cache),
          detail: cache ? `Cache-Control: ${cache}.` : 'The home page sends no Cache-Control.',
        },
      ]);
    } catch (error) {
      return verificationResult([failed('conditional-get', error, 'Could not reach the page.')]);
    }
  },
};

/**
 * Keeps crawlers out of internal search results and comment-reply links in robots.txt (connector 1.36):
 * those URLs are endless and repeat the site, so crawlers waste their visits there. Verified by reading robots.txt.
 */
export const crawlTrapsFixer: ConnectorFixer = {
  id: CRAWL_TRAPS_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => finding.id === 'seo-crawl-traps')) return null;
    const file = context?.seo?.robotsFile === true;
    return {
      type: 'set_crawl_traps',
      title: 'Keep crawlers out of internal search and reply links',
      description:
        'robots.txt asks crawlers to skip your internal search results (/?s=, /search/) and comment-reply links (?replytocom=). They are endless and repeat your pages, so crawlers spend their visits on real content instead. Undo removes the rules.' +
        (file ? ' A robots.txt file exists on the server: add the lines to it yourself.' : ''),
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['crawlTraps'],
      verification: {
        kind: 'api',
        expectation: 'robots.txt now disallows internal search.',
        assertions: ['Disallow: /?s='],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_crawl_traps', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    const fetchImpl = context.fetchImpl ?? fetch;
    try {
      const url = new URL('/robots.txt', context.siteUrl);
      url.searchParams.set('gs360_verify', String(Date.now()));
      const response = await fetchImpl(url.toString(), { redirect: 'follow', cache: 'no-store', headers: { Accept: '*/*', 'User-Agent': USER_AGENT } });
      const text = response.ok ? await response.text() : '';
      const ok = /^\s*disallow\s*:\s*\/\?s=/im.test(text);
      return verificationResult([
        { name: 'robots.txt', ok, detail: ok ? 'robots.txt now skips internal search.' : 'robots.txt does not skip internal search yet. A cache may still serve the old file, or a robots.txt file on the server needs the lines added by hand.' },
      ]);
    } catch (error) {
      return verificationResult([failed('robots.txt', error, 'Could not read robots.txt.')]);
    }
  },
};

/**
 * Gives pages that have no meta description one made from their own words (connector 1.32): the excerpt,
 * else the first sentences, else the term, author or site description. Descriptions that exist are never
 * replaced. Verified by reading the home page, which must now carry a description.
 */
export const metaFallbackFixer: ConnectorFixer = {
  id: META_FALLBACK_FIXER_ID,
  executor: 'wp-connector',

  plan(findings) {
    if (!findings.some((finding) => finding.id === 'seo-meta-desc-missing' || finding.id === 'seo-page-descriptions')) return null;
    return {
      type: 'set_meta_fallback',
      title: 'Give pages without a description one',
      description:
        'A page with no meta description gets one made from its own words: the excerpt, else the first sentences, else the category, tag or author description, else the site tagline. Descriptions that exist are never replaced, and the page itself is not changed. Reviewed descriptions you write later take its place. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['metaFallback'],
      verification: {
        kind: 'api',
        expectation: 'The home page now has a meta description.',
        assertions: ['meta name="description"'],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_meta_fallback', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    try {
      const html = await homePage(context);
      const page = parseSeoPage(html, context.siteUrl);
      const found = Boolean(page.description);
      return verificationResult([
        {
          name: 'meta-description',
          ok: found,
          detail: found
            ? `The home page has a description (${page.description!.length} characters).`
            : 'The home page still has no description. It needs a tagline (Settings → General) or text of its own, and a page cache may serve the old page.',
        },
      ]);
    } catch (error) {
      return verificationResult([failed('meta-description', error, 'Could not reach the page.')]);
    }
  },
};

/**
 * Gives pages whose head has no <title> one built the WordPress way (connector 1.41): page title and site
 * name. Titles that exist are never replaced. Verified by reading the home page, which must now have a title.
 */
export const titleFallbackFixer: ConnectorFixer = {
  id: TITLE_FALLBACK_FIXER_ID,
  executor: 'wp-connector',

  plan(findings) {
    if (!findings.some((finding) => finding.id === 'seo-title-missing' || finding.id === 'seo-page-titles')) return null;
    return {
      type: 'set_title_fallback',
      title: 'Give pages without a title tag one',
      description:
        'A page with no title tag gets one built the way WordPress builds titles: the page title and the site name. Titles that exist are never replaced, and the page itself is not changed. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['titleFallback'],
      verification: {
        kind: 'api',
        expectation: 'The home page now has a title tag.',
        assertions: ['<title'],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_title_fallback', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    try {
      const html = await homePage(context);
      const page = parseSeoPage(html, context.siteUrl);
      const found = Boolean(page.title);
      return verificationResult([
        {
          name: 'title',
          ok: found,
          detail: found
            ? `The home page has a title (${page.title!.length} characters).`
            : 'The home page still has no title. A page cache may serve the old page.',
        },
      ]);
    } catch (error) {
      return verificationResult([failed('title', error, 'Could not reach the page.')]);
    }
  },
};

/**
 * Adds the standard mobile viewport tag to pages that have none (connector 1.42). Without it phones draw the
 * page at desktop width and Google's mobile-first indexing sees a page that is not mobile-friendly. A tag
 * that exists is never replaced. Verified by reading the home page.
 */
export const viewportFixer: ConnectorFixer = {
  id: VIEWPORT_FIXER_ID,
  executor: 'wp-connector',

  plan(findings) {
    if (!findings.some((finding) => finding.id === 'seo-viewport-missing')) return null;
    return {
      type: 'set_viewport',
      title: 'Add the mobile viewport tag',
      description:
        'A page with no viewport tag gets the standard one (width=device-width, initial-scale=1), so phones show it at their real width. A viewport tag that exists is never replaced, and the page itself is not changed. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['viewport'],
      verification: {
        kind: 'api',
        expectation: 'The home page now has a viewport tag.',
        assertions: ['meta name="viewport"'],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_viewport', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    try {
      const html = await homePage(context);
      const found = /<meta[^>]+name=["']viewport["']/i.test(html);
      return verificationResult([
        {
          name: 'viewport',
          ok: found,
          detail: found ? 'The home page has a viewport tag.' : 'The home page still has no viewport tag. A page cache may serve the old page.',
        },
      ]);
    } catch (error) {
      return verificationResult([failed('viewport', error, 'Could not reach the page.')]);
    }
  },
};

/**
 * Adds the missing x-default to pages that link their language versions (connector 1.43): it points at the
 * version in the site's own language, so visitors in other languages land somewhere sensible. An x-default
 * that exists is never replaced, and nothing is added when no version clearly matches the site language.
 * Verified by reading the home page.
 */
export const hreflangDefaultFixer: ConnectorFixer = {
  id: HREFLANG_DEFAULT_FIXER_ID,
  executor: 'wp-connector',

  plan(findings) {
    if (!findings.some((finding) => finding.id === 'seo-hreflang')) return null;
    return {
      type: 'set_hreflang_default',
      title: 'Name a default language version',
      description:
        'Pages that link their language versions but name no default get an x-default pointing at the version in your site language (Settings → General), so visitors in other languages land somewhere sensible. An x-default that exists is never replaced, and nothing is added when no version clearly matches your site language. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['hreflangDefault'],
      verification: {
        kind: 'api',
        expectation: 'The home page now names an x-default language version.',
        assertions: ['hreflang="x-default"'],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_hreflang_default', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    try {
      const html = await homePage(context);
      const found = /hreflang\s*=\s*["']x-default["']/i.test(html);
      return verificationResult([
        {
          name: 'hreflang-default',
          ok: found,
          detail: found
            ? 'The home page names a default language version.'
            : 'The home page still has no x-default. No language version may match your site language (Settings → General), or a page cache may serve the old page.',
        },
      ]);
    } catch (error) {
      return verificationResult([failed('hreflang-default', error, 'Could not reach the page.')]);
    }
  },
};

/**
 * Links the site logo as the icon on pages that link no icon (connector 1.44), so browser tabs and search
 * results show something other than a blank globe. A site icon, or any icon a theme prints, always wins, and
 * nothing is added when the site has no logo. Verified by reading the home page.
 */
export const faviconFixer: ConnectorFixer = {
  id: FAVICON_FIXER_ID,
  executor: 'wp-connector',

  plan(findings) {
    if (!findings.some((finding) => finding.id === 'seo-favicon-missing')) return null;
    return {
      type: 'set_favicon',
      title: 'Use the site logo as the site icon',
      description:
        'A page that links no icon gets your site logo (Appearance → Customize) as its icon, so browser tabs and search results show your brand. A site icon you set, or any icon a theme prints, always wins, and nothing is added when your site has no logo. Undo switches it off.',
      risk: 'low',
      autoApplyEligible: true,
      requiresApproval: false,
      requiredCapabilities: ['favicon'],
      verification: {
        kind: 'api',
        expectation: 'The home page now links an icon.',
        assertions: ['rel="icon"'],
      },
      payload: { enabled: true },
    };
  },

  toConnectorRequest(action) {
    return { id: action.id, type: 'set_favicon', payload: { enabled: action.payload.enabled !== false } };
  },

  async verify(context) {
    try {
      const html = await homePage(context);
      const found = /<link[^>]+rel=["'][^"']*\bicon\b/i.test(html);
      return verificationResult([
        {
          name: 'favicon',
          ok: found,
          detail: found
            ? 'The home page links an icon.'
            : 'The home page still links no icon. Your site may have no logo yet (Appearance → Customize → Site Identity), or a page cache may serve the old page.',
        },
      ]);
    } catch (error) {
      return verificationResult([failed('favicon', error, 'Could not reach the page.')]);
    }
  },
};

export const singleH1Fixer: ConnectorFixer = {
  id: SINGLE_H1_FIXER_ID,
  executor: 'wp-connector',

  plan(findings, context) {
    if (!findings.some((finding) => MULTIPLE_H1_FINDINGS.has(finding.id))) return null;
    const css = context?.headingCss?.css ?? '';
    // The look is kept when the theme's own H1 rules were copied; without them it may change.
    const keepsLook = Boolean(css) && (context?.headingCss?.themeRules ?? 0) > 0;
    return {
      type: 'set_heading_fix',
      title: 'Keep one H1 per page',
      description: keepsLook
        ? "Each page keeps its first H1; later H1 headings are shown as H2s that use your theme's own H1 styles, on every screen size, so the layout does not change. The content in WordPress is not edited. Undo shows them as H1 again."
        : "Each page keeps its first H1; later H1 headings are shown as H2s. Your theme's H1 styles could not be read, so they may look different: check the page and undo if needed. The content in WordPress is not edited.",
      // Without the measured look the layout may change, so it needs the user's click.
      risk: keepsLook ? 'low' : 'medium',
      autoApplyEligible: keepsLook,
      requiresApproval: !keepsLook,
      requiredCapabilities: ['headingFix'],
      verification: {
        kind: 'api',
        expectation: 'The home page has one H1.',
        assertions: ['h1 count = 1'],
      },
      payload: { enabled: true, css },
    };
  },

  toConnectorRequest(action) {
    const css = cleanHeadingCss(action.payload.css);
    if (css === null) return null;
    const payload: WordPressHeadingFixPayload = { enabled: action.payload.enabled !== false, css };
    return { id: action.id, type: 'set_heading_fix', payload };
  },

  async verify(context) {
    try {
      const html = await homePage(context);
      const count = parseSeoPage(html, context.siteUrl).h1.length;
      return verificationResult([{
        name: 'h1:count',
        ok: count <= 1,
        detail: count <= 1 ? 'The home page has one H1.' : `The home page still has ${count} H1 headings. A page cache may still serve the old page.`,
      }]);
    } catch (error) {
      return verificationResult([failed('h1:fetch', error, 'Could not reach the home page.')]);
    }
  },
};
