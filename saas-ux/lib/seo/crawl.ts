// lib/seo/crawl.ts
//
// Collects what the SEO/GEO checks need from a live site: robots.txt,
// llms.txt, the XML sitemap and up to MAX_PAGES pages (the homepage plus
// pages from the sitemap, or linked from the homepage). Every request goes
// through the same SSRF guard as the rest of the scanner, with size and time
// limits, and nothing failing here fails the crawl: a missing input becomes
// `unknown` in the rules.

import 'server-only';

import { fetchFollowingSafely, type UrlValidator } from '@/lib/net/safeFetch';
import { parseSeoPage } from '@/lib/engine/seo/page';
import { toCrawlPage, type SeoCrawl, type SeoCrawlPage, type SeoTextFile } from '@/lib/engine/seo/facts';
import { parseRobots } from '@/lib/engine/seo/robots';
import { coverageOf, pickAcrossTemplates, templateOf } from '@/lib/engine/seo/coverage';

export const MAX_PAGES = 10;
const PAGE_BYTES = 1_500_000;
const TEXT_BYTES = 300_000;
const SITEMAP_BYTES = 5_000_000;
const FETCH_TIMEOUT_MS = 6000;
const BUDGET_MS = 25_000;
const CONCURRENCY = 3;
const MAX_CHILD_SITEMAPS = 3;
const NON_PAGE = /\.(xml|pdf|jpe?g|png|gif|webp|avif|svg|zip|mp4|mp3|docx?|xlsx?|pptx?|css|js|json|txt)(\?|$)/i;
const HEADERS = { 'User-Agent': 'GetSafe360Bot/1.0 (+https://www.getsafe360.ai)', Accept: 'text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.5' };

/** Reads at most `max` bytes of a response body as text. */
async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.byteLength;
  }
  try {
    await reader.cancel();
  } catch {
    /* already closed */
  }
  const all = new Uint8Array(Math.min(size, max));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, Math.min(chunk.byteLength, all.length - offset));
    all.set(part, offset);
    offset += part.byteLength;
    if (offset >= all.length) break;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(all);
}

interface Fetched {
  status: number;
  url: string;
  contentType: string;
  body: string;
}

async function get(url: string, max: number, validate?: UrlValidator, deadline = Infinity): Promise<Fetched | null> {
  const remaining = deadline - Date.now();
  if (remaining < 500) return null;
  // One timer for the whole request, body included: fetchWithTimeout's own
  // timer stops at the headers, and a site can stall the body after that.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(FETCH_TIMEOUT_MS, remaining));
  try {
    const res = await fetchFollowingSafely(url, { timeoutMs: Math.min(FETCH_TIMEOUT_MS, remaining), validate, headers: HEADERS, signal: controller.signal });
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const body = res.status >= 200 && res.status < 300 ? await readCapped(res, max) : '';
    if (!body) {
      try {
        await res.body?.cancel();
      } catch {
        /* not needed */
      }
    }
    return { status: res.status, url: res.url || url, contentType, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function textFile(fetched: Fetched | null): SeoTextFile {
  if (!fetched) return { status: 'error', text: null, contentType: null };
  if (fetched.status === 404 || fetched.status === 410) return { status: 'missing', text: null, contentType: fetched.contentType };
  if (fetched.status < 200 || fetched.status >= 300) return { status: 'error', text: null, contentType: fetched.contentType };
  // A soft 404 (an HTML page served for any path) is not the file.
  if (fetched.contentType.includes('text/html') || /^\s*<(!doctype|html)/i.test(fetched.body)) {
    return { status: 'missing', text: null, contentType: fetched.contentType };
  }
  return { status: 'ok', text: fetched.body, contentType: fetched.contentType };
}

const locs = (xml: string) =>
  [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));

async function readSitemap(candidates: string[], listedInRobots: boolean, validate: UrlValidator | undefined, deadline: number) {
  // `missing` only when every address answered and none was a sitemap;
  // a timeout or server error leaves it unobserved.
  let unobserved = false;
  for (const candidate of candidates) {
    const fetched = await get(candidate, SITEMAP_BYTES, validate, deadline);
    if (!fetched || fetched.status >= 500 || fetched.status === 429) {
      unobserved = true;
      continue;
    }
    if (fetched.status !== 200 || !/<(urlset|sitemapindex)\b/i.test(fetched.body)) continue;

    let urls: string[] = [];
    let hasLastmod = /<lastmod>/i.test(fetched.body);
    if (/<sitemapindex\b/i.test(fetched.body)) {
      for (const child of locs(fetched.body).slice(0, MAX_CHILD_SITEMAPS)) {
        const sub = await get(child, SITEMAP_BYTES, validate, deadline);
        if (sub && sub.status === 200 && /<urlset\b/i.test(sub.body)) {
          urls = urls.concat(locs(sub.body));
          hasLastmod ||= /<lastmod>/i.test(sub.body);
        }
      }
    } else {
      urls = locs(fetched.body);
    }
    return { status: 'ok' as const, url: fetched.url, urls, listedInRobots, hasLastmod };
  }
  return { status: unobserved ? ('error' as const) : ('missing' as const), url: null, urls: [] as string[], listedInRobots, hasLastmod: false };
}

/** Same-host page URLs from the candidates, without files, duplicates or the home page itself. */
function pageCandidates(home: string, candidates: string[]): string[] {
  const homeUrl = new URL(home);
  const host = homeUrl.hostname.replace(/^www\./, '');
  const seen = new Set<string>([homeUrl.toString().replace(/\/$/, '')]);
  const out: string[] = [];
  for (const candidate of candidates) {
    let url: URL;
    try {
      url = new URL(candidate, homeUrl);
    } catch {
      continue;
    }
    if (url.hostname.replace(/^www\./, '') !== host || NON_PAGE.test(url.pathname)) continue;
    url.hash = '';
    const key = url.toString().replace(/\/$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url.toString());
  }
  return out;
}

/** Fetches and parses pages, a few at a time, until the deadline. */
async function fetchPages(
  urls: string[],
  inSitemap: (url: string) => boolean,
  validate: UrlValidator | undefined,
  deadline: number,
): Promise<{ pages: SeoCrawlPage[]; errors: number }> {
  const pages: SeoCrawlPage[] = [];
  let errors = 0;
  for (let i = 0; i < urls.length; i += CONCURRENCY) {
    const batch = await Promise.all(urls.slice(i, i + CONCURRENCY).map((url) => get(url, PAGE_BYTES, validate, deadline)));
    batch.forEach((fetched, j) => {
      if (fetched && fetched.status === 200 && fetched.contentType.includes('html') && fetched.body) {
        const url = fetched.url || urls[i + j];
        pages.push(toCrawlPage(parseSeoPage(fetched.body, url), inSitemap(url), false));
      } else {
        errors += 1;
      }
    });
    if (Date.now() > deadline) break;
  }
  return { pages, errors };
}

async function loadSitemap(origin: string, validate: UrlValidator | undefined, deadline: number) {
  const robots = textFile(await get(`${origin}/robots.txt`, TEXT_BYTES, validate, deadline));
  const robotsSitemaps = robots.text ? parseRobots(robots.text).sitemaps : [];
  return readSitemap(
    [...robotsSitemaps, `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`],
    robotsSitemaps.length > 0,
    validate,
    deadline,
  );
}

/**
 * Checks more pages of one kind (a template from the crawl's coverage), spread over
 * what the sitemap lists and skipping pages already checked. Reads the sitemap again
 * instead of storing every address.
 */
export async function crawlMore(
  siteUrl: string,
  opts: { template: string; have: string[]; limit?: number; validate?: UrlValidator },
): Promise<{ pages: SeoCrawlPage[]; remaining: number; errors: number }> {
  const deadline = Date.now() + BUDGET_MS;
  const origin = new URL(siteUrl).origin;
  const sitemap = await loadSitemap(origin, opts.validate, deadline);
  const listed = new Set(sitemap.urls.map((url) => url.replace(/\/$/, '')));
  const haveKeys = new Set(opts.have.map((url) => url.replace(/\/$/, '')));
  const candidates = pageCandidates(origin, sitemap.urls).filter(
    (url) => templateOf(url) === opts.template && !haveKeys.has(url.replace(/\/$/, '')),
  );
  const limit = Math.max(1, Math.min(opts.limit ?? MAX_PAGES, MAX_PAGES));
  const picked = pickAcrossTemplates(candidates, limit);
  const { pages, errors } = await fetchPages(picked, (url) => listed.has(url.replace(/\/$/, '')), opts.validate, deadline);
  return { pages, remaining: Math.max(0, candidates.length - picked.length), errors };
}

/**
 * Every page address the sitemap lists (same site, no files, not the home page), and whether the list is
 * complete. Used by checks that need the whole site, such as orphan pages.
 */
export async function listSitemapPages(siteUrl: string, opts: { validate?: UrlValidator } = {}): Promise<{ status: 'ok' | 'missing' | 'error'; urls: string[] }> {
  const deadline = Date.now() + BUDGET_MS;
  const origin = new URL(siteUrl).origin;
  const sitemap = await loadSitemap(origin, opts.validate, deadline);
  return { status: sitemap.status, urls: pageCandidates(origin, sitemap.urls) };
}

export async function crawlSite(siteUrl: string, opts: { validate?: UrlValidator; maxPages?: number } = {}): Promise<SeoCrawl> {
  const { validate } = opts;
  const maxPages = Math.max(1, Math.min(opts.maxPages ?? MAX_PAGES, MAX_PAGES));
  const deadline = Date.now() + BUDGET_MS;
  const startedAt = new Date().toISOString();

  const home = await get(siteUrl, PAGE_BYTES, validate, deadline);
  const homeUrl = home?.url ?? siteUrl;
  const origin = new URL(homeUrl).origin;

  const [robotsFetched, llmsFetched] = await Promise.all([
    get(`${origin}/robots.txt`, TEXT_BYTES, validate, deadline),
    get(`${origin}/llms.txt`, TEXT_BYTES, validate, deadline),
  ]);
  const robots = textFile(robotsFetched);
  const llms = textFile(llmsFetched);

  const robotsSitemaps = robots.text ? parseRobots(robots.text).sitemaps : [];
  const sitemap = await readSitemap(
    [...robotsSitemaps, `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`],
    robotsSitemaps.length > 0,
    validate,
    deadline,
  );

  const listed = new Set(sitemap.urls.map((url) => url.replace(/\/$/, '')));
  const inSitemap = (url: string) => listed.has(url.replace(/\/$/, ''));
  const pages: SeoCrawlPage[] = [];
  let pageErrors = 0;
  const homeOk = home && home.status === 200 && home.contentType.includes('html') && home.body;
  const homePage = homeOk ? parseSeoPage(home.body, homeUrl) : null;
  if (homePage) pages.push(toCrawlPage(homePage, inSitemap(homeUrl), true));
  else pageErrors += 1;

  // One page of every kind the sitemap lists before a second of any, so a site whose first
  // sitemap entries are all blog posts still has its products and landing pages looked at.
  const fromLinks = homePage?.internalLinks ?? [];
  const fromSitemap = pageCandidates(homeUrl, sitemap.urls);
  const pool = pageCandidates(homeUrl, [...sitemap.urls, ...fromLinks]);
  const others = pickAcrossTemplates(pool, maxPages - 1);
  const fetched = await fetchPages(others, inSitemap, validate, deadline);
  pages.push(...fetched.pages);
  pageErrors += fetched.errors;

  return {
    origin,
    checkedAt: startedAt,
    robots,
    llms,
    sitemap: { status: sitemap.status, url: sitemap.url, urlCount: sitemap.urls.length, listedInRobots: sitemap.listedInRobots, hasLastmod: sitemap.hasLastmod },
    pages,
    pageErrors,
    coverage: fromSitemap.length > 0 ? coverageOf([homeUrl, ...fromSitemap]) : undefined,
  };
}
