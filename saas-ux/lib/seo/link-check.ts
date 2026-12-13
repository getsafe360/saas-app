// lib/seo/link-check.ts
//
// Broken internal links. The crawl reads a few pages; this lists the internal links on them,
// the server checks where each one ends up, and this decides what is worth telling the person:
// links that end in 404/410, and redirect chains of two or more hops. A link that could not
// be checked (timeout, server error) is never called broken. Pure; the requests live in
// link-check-run.ts.

import { parse } from 'node-html-parser';
import { z } from 'zod';

export const MAX_LINKS_PER_PAGE = 60;
export const MAX_LINKS_TOTAL = 150;
export const MAX_PAGES = 6;
export const MAX_REDIRECTS_PER_APPLY = 10;

export interface FoundLink {
  /** Absolute address, no fragment. */
  url: string;
  text: string;
}

const SKIP_PATH = /^\/(wp-(admin|json|login\.php|content|includes)|feed|xmlrpc\.php)(\/|$)/i;
const SKIP_QUERY = /(^|&)(replytocom|s|preview|doing_wp_cron)=/i;

export const pathOf = (url: string): string => {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || '/';
  } catch {
    return url;
  }
};

/** Internal links of one page, once each, without admin, feed and comment-reply addresses. */
export function extractLinks(html: string, pageUrl: string, siteHost: string): FoundLink[] {
  const root = parse(html, { comment: false, blockTextElements: { script: true, style: true, noscript: true, pre: true } });
  const seen = new Set<string>();
  const out: FoundLink[] = [];
  for (const a of root.querySelectorAll('a')) {
    const href = a.getAttribute('href')?.trim();
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript|sms):/i.test(href)) continue;
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.host !== siteHost) continue;
    if (SKIP_PATH.test(url.pathname) || SKIP_QUERY.test(url.search.slice(1))) continue;
    url.hash = '';
    const key = url.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: key, text: a.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) });
    if (out.length >= MAX_LINKS_PER_PAGE) break;
  }
  return out;
}

// ---- results ----

export interface LinkResult {
  /** Final status after following redirects; 0 when the link could not be checked. */
  status: number;
  /** Number of redirects followed. */
  hops: number;
  finalUrl: string;
}

export type LinkVerdict = 'ok' | 'broken' | 'chain' | 'redirect' | 'unchecked';

export function verdictOf(result: LinkResult): LinkVerdict {
  if (result.status === 404 || result.status === 410) return 'broken';
  if (result.status === 0 || result.status >= 400) return 'unchecked';
  if (result.hops >= 2) return 'chain';
  if (result.hops === 1) return 'redirect';
  return 'ok';
}

export interface LinkProblem {
  url: string;
  path: string;
  kind: 'broken' | 'chain';
  status: number;
  /** For a chain: where it ends. */
  finalPath: string | null;
  hops: number;
  /** Up to five pages that link to it, with the link text. */
  foundOn: Array<{ path: string; text: string }>;
}

export interface LinkSummary {
  checked: number;
  unchecked: number;
  redirects: number;
  problems: LinkProblem[];
}

export function summarize(
  pages: ReadonlyArray<{ path: string; links: ReadonlyArray<FoundLink> }>,
  results: ReadonlyMap<string, LinkResult>,
): LinkSummary {
  const sources = new Map<string, Array<{ path: string; text: string }>>();
  for (const page of pages) {
    for (const link of page.links) sources.set(link.url, [...(sources.get(link.url) ?? []), { path: page.path, text: link.text }]);
  }
  const summary: LinkSummary = { checked: 0, unchecked: 0, redirects: 0, problems: [] };
  for (const [url, from] of sources) {
    const result = results.get(url);
    if (!result) {
      summary.unchecked++;
      continue;
    }
    const verdict = verdictOf(result);
    if (verdict === 'unchecked') summary.unchecked++;
    else summary.checked++;
    if (verdict === 'redirect') summary.redirects++;
    if (verdict === 'broken' || verdict === 'chain') {
      summary.problems.push({
        url,
        path: pathOf(url),
        kind: verdict,
        status: result.status,
        finalPath: verdict === 'chain' ? pathOf(result.finalUrl) : null,
        hops: result.hops,
        foundOn: from.slice(0, 5),
      });
    }
  }
  // Broken first, then the most linked-to.
  summary.problems.sort((a, b) => (a.kind === b.kind ? b.foundOn.length - a.foundOn.length : a.kind === 'broken' ? -1 : 1));
  return summary;
}

// ---- where a broken link could go ----

const tokens = (value: string): string[] =>
  [...new Set(decodeSafe(value).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3 && !/^\d+$/.test(t)))];

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export interface TargetOption {
  path: string;
  title: string;
}

/** Pages of the site whose address or title shares words with the broken address, best first. Never guesses beyond that. */
export function suggestTargets(brokenPath: string, pages: ReadonlyArray<TargetOption>, limit = 3): TargetOption[] {
  const wanted = tokens(brokenPath.split('?')[0]);
  if (wanted.length === 0) return [];
  return pages
    .filter((page) => page.path !== brokenPath)
    .map((page) => {
      const have = new Set(tokens(`${page.path.split('?')[0]} ${page.title}`));
      return { page, score: wanted.filter((t) => have.has(t)).length / wanted.length };
    })
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.page.path.length - b.page.path.length)
    .slice(0, limit)
    .map((x) => x.page);
}

// ---- apply ----

const sitePath = z.string().min(1).max(300).regex(/^\/(?!\/)[^\\\s]*$/);

export const redirectApplySchema = z.object({
  action: z.literal('apply'),
  redirects: z.array(z.object({ from: sitePath, to: sitePath })).min(1).max(MAX_REDIRECTS_PER_APPLY),
});

export const redirectActionId = (from: string) => `seo-redirect:${from.slice(0, 200)}`;
