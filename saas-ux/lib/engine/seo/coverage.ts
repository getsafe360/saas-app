// lib/engine/seo/coverage.ts
//
// Coverage of a large site: which kinds of pages ("templates") its sitemap lists,
// how many of each, which of them were actually checked, and what the checked
// ones suggest about the rest. Pure; the crawler supplies the URLs and pages.

import type { SeoCrawl, SeoCrawlPage } from './facts';

export interface SeoCoverageTemplate {
  id: string;
  /** Pages of this kind the sitemap lists. */
  urls: number;
}

export interface SeoCoverage {
  sitemapUrls: number;
  /** Largest first; the smallest kinds are folded into OTHER_TEMPLATE. */
  templates: SeoCoverageTemplate[];
}

export const HOME_TEMPLATE = '/';
export const OTHER_TEMPLATE = '(other)';
export const MAX_TEMPLATES = 12;
/** Pages kept per site across the first scan and every "check more". */
export const MAX_STORED_PAGES = 60;

const LANGUAGE_SEGMENT = /^[a-z]{2}(?:-[a-z]{2})?$/i;

/**
 * The kind of page a URL is: its first path folder (`/blog/*`), `/*` for pages
 * directly under the root, `/{year}/*` for dated permalinks. A leading language
 * folder (`/de/…`) is ignored so translated pages group with their originals.
 */
export function templateOf(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return OTHER_TEMPLATE;
  }
  let segments = parsed.pathname.split('/').filter(Boolean).map((s) => s.toLowerCase());
  if (segments.length > 1 && LANGUAGE_SEGMENT.test(segments[0])) segments = segments.slice(1);
  if (segments.length === 0) return parsed.search ? '/?*' : HOME_TEMPLATE;
  if (segments.length === 1) return '/*';
  if (/^\d{4}$/.test(segments[0])) return '/{year}/*';
  return `/${segments[0]}/*`;
}

/** Counts pages by template and keeps the largest MAX_TEMPLATES; the rest become one "other" group. */
export function coverageOf(urls: ReadonlyArray<string>): SeoCoverage {
  const counts = new Map<string, number>();
  for (const url of urls) {
    const id = templateOf(url);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const sorted = [...counts].map(([id, n]) => ({ id, urls: n })).sort((a, b) => b.urls - a.urls || a.id.localeCompare(b.id));
  const kept = sorted.slice(0, MAX_TEMPLATES);
  const rest = sorted.slice(MAX_TEMPLATES).reduce((sum, t) => sum + t.urls, 0);
  if (rest > 0) kept.push({ id: OTHER_TEMPLATE, urls: rest });
  return { sitemapUrls: urls.length, templates: kept };
}

/** `count` items spread evenly over the list, so a sample is not just the newest (or oldest) pages. */
export function spread<T>(items: ReadonlyArray<T>, count: number): T[] {
  if (count <= 0) return [];
  if (items.length <= count) return [...items];
  return Array.from({ length: count }, (_, i) => items[Math.floor(((i + 0.5) * items.length) / count)]);
}

/**
 * Picks `limit` URLs so that every kind of page is checked once before any kind
 * is checked twice, biggest kinds first. A kind never gets more than its share
 * of what remains once all kinds have one.
 */
export function pickAcrossTemplates(urls: ReadonlyArray<string>, limit: number): string[] {
  const groups = new Map<string, string[]>();
  for (const url of urls) {
    const id = templateOf(url);
    groups.set(id, [...(groups.get(id) ?? []), url]);
  }
  const order = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const take = new Map<string, number>(order.map(([id]) => [id, 0]));
  let left = Math.min(limit, urls.length);
  while (left > 0) {
    let progressed = false;
    for (const [id, list] of order) {
      if (left === 0) break;
      if (take.get(id)! < list.length) {
        take.set(id, take.get(id)! + 1);
        left -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return order.flatMap(([id, list]) => spread(list, take.get(id)!));
}

export interface TemplateIssueRate {
  /** Checked pages with the problem. */
  found: number;
  /** Rough count over all pages of the kind; null when too few were checked to say. */
  estimate: number | null;
}

export interface TemplateSummary {
  id: string;
  urls: number;
  checked: number;
  missingTitle: TemplateIssueRate;
  missingDescription: TemplateIssueRate;
  notOneH1: TemplateIssueRate;
  noStructuredData: TemplateIssueRate;
}

/** An estimate needs at least this many checked pages of the kind. */
export const MIN_CHECKED_FOR_ESTIMATE = 3;

function rate(pages: ReadonlyArray<SeoCrawlPage>, total: number, test: (page: SeoCrawlPage) => boolean): TemplateIssueRate {
  const found = pages.filter(test).length;
  const canEstimate = pages.length >= MIN_CHECKED_FOR_ESTIMATE && total > pages.length;
  return { found, estimate: canEstimate ? Math.round((found / pages.length) * total) : null };
}

/**
 * Per kind of page: how many the sitemap lists, how many were checked, and what the
 * checked ones had wrong. Pages of a kind the sitemap did not list still count under their own kind.
 */
export function summarizeCoverage(crawl: Pick<SeoCrawl, 'pages' | 'coverage'>): { sitemapUrls: number; templates: TemplateSummary[] } {
  const listed = new Map((crawl.coverage?.templates ?? []).map((t) => [t.id, t.urls]));
  const known = new Set(listed.keys());
  const byTemplate = new Map<string, SeoCrawlPage[]>();
  for (const page of crawl.pages) {
    let id = page.isHome ? HOME_TEMPLATE : templateOf(page.url);
    if (!known.has(id) && known.has(OTHER_TEMPLATE) && id !== HOME_TEMPLATE) id = OTHER_TEMPLATE;
    byTemplate.set(id, [...(byTemplate.get(id) ?? []), page]);
  }
  const ids = new Set([...listed.keys(), ...byTemplate.keys()]);
  const templates = [...ids].map((id): TemplateSummary => {
    const pages = byTemplate.get(id) ?? [];
    const urls = Math.max(listed.get(id) ?? 0, pages.length);
    return {
      id,
      urls,
      checked: pages.length,
      missingTitle: rate(pages, urls, (p) => !p.title.trim()),
      missingDescription: rate(pages, urls, (p) => !p.description.trim()),
      notOneH1: rate(pages, urls, (p) => p.h1.length !== 1),
      noStructuredData: rate(pages, urls, (p) => p.schema.types.length === 0),
    };
  });
  templates.sort((a, b) => b.urls - a.urls || a.id.localeCompare(b.id));
  return { sitemapUrls: crawl.coverage?.sitemapUrls ?? 0, templates };
}
