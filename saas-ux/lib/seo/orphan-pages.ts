// lib/seo/orphan-pages.ts
//
// Orphan pages: pages the sitemap lists that no other page of the site links to. Search engines
// find them through the sitemap, but a page with no internal links gets little weight and visitors
// cannot reach it. Only exact on small sites, where every page can be read, so a site over
// MAX_PAGES is refused instead of guessed at. Pure; the requests live in the route.

import { parse } from 'node-html-parser';

/** Every page of a site up to this size is read, so "no page links here" is a fact, not a sample. */
export const MAX_PAGES = 60;
export const MAX_SUGGESTIONS = 3;

export interface ReadPage {
  /** Address path without query or trailing slash ("/" for the home page). */
  path: string;
  title: string;
  noindex: boolean;
  /** Paths this page links to (same site, once each). */
  links: string[];
}

export interface Orphan {
  path: string;
  title: string;
  /** Pages that talk about the same thing and could link to it, best first. */
  suggestions: Array<{ path: string; title: string }>;
}

const SKIP_PATH = /^\/(wp-(admin|json|login\.php|content|includes)|feed|xmlrpc\.php)(\/|$)/i;
const NON_PAGE = /\.(xml|pdf|jpe?g|png|gif|webp|avif|svg|zip|mp4|mp3|docx?|xlsx?|pptx?|css|js|json|txt)$/i;

/** The key two addresses of the same page share: path only, no trailing slash, "/" for home. */
export function pathKey(url: string, base: string): string | null {
  try {
    const parsed = new URL(url, base);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const path = parsed.pathname.replace(/\/+$/, '');
    return path === '' ? '/' : path;
  } catch {
    return null;
  }
}

const sameSite = (a: URL, b: URL) => a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '');

/** Title, robots and internal links of one page. */
export function readPage(html: string, pageUrl: string): ReadPage | null {
  const base = new URL(pageUrl);
  const path = pathKey(pageUrl, pageUrl);
  if (!path) return null;
  const root = parse(html, { comment: false, blockTextElements: { script: true, style: true, noscript: true, pre: true } });
  const title = (root.querySelector('title')?.textContent ?? root.querySelector('h1')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const robots = (root.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '').toLowerCase();
  const links = new Set<string>();
  for (const anchor of root.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href')?.trim();
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript|sms):/i.test(href)) continue;
    let target: URL;
    try {
      target = new URL(href, base);
    } catch {
      continue;
    }
    if (!sameSite(target, base) || SKIP_PATH.test(target.pathname) || NON_PAGE.test(target.pathname)) continue;
    const key = pathKey(target.toString(), pageUrl);
    if (key && key !== path) links.add(key);
  }
  return { path, title, noindex: /noindex/.test(robots), links: [...links] };
}

const WORD = /[\p{L}\p{N}]{4,}/gu;
const words = (text: string) => new Set((text.toLowerCase().match(WORD) ?? []));

/** Pages the sitemap lists that no other read page links to (not the home page, not pages kept out of search), each with pages that could link to it. */
export function findOrphans(pages: ReadonlyArray<ReadPage>): Orphan[] {
  const inbound = new Map<string, number>();
  for (const page of pages) for (const link of page.links) inbound.set(link, (inbound.get(link) ?? 0) + 1);

  const orphans: Orphan[] = [];
  for (const page of pages) {
    // A page kept out of search on purpose is not a problem when nothing links to it.
    if (page.path === '/' || page.noindex || inbound.has(page.path)) continue;
    const mine = words(`${page.title} ${page.path.replace(/[-_/]+/g, ' ')}`);
    const suggestions = pages
      .filter((other) => other.path !== page.path && !other.noindex && other.title)
      .map((other) => {
        const theirs = words(`${other.title} ${other.path.replace(/[-_/]+/g, ' ')}`);
        let shared = 0;
        for (const word of mine) if (theirs.has(word)) shared += 1;
        return { path: other.path, title: other.title, shared };
      })
      .filter((candidate) => candidate.shared > 0)
      .sort((a, b) => b.shared - a.shared || a.path.localeCompare(b.path))
      .slice(0, MAX_SUGGESTIONS)
      .map(({ path, title }) => ({ path, title }));
    orphans.push({ path: page.path, title: page.title, suggestions });
  }
  return orphans.sort((a, b) => a.path.localeCompare(b.path));
}
