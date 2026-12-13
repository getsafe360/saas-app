// GET  /api/sites/[id]/seo-geo/coverage            kinds of page, how many were checked, what they showed
// POST /api/sites/[id]/seo-geo/coverage {template} check up to 10 more pages of one kind
//
// Large sites are checked as a sample. This shows how much of each kind of page the
// sample covers and lets the person deepen it one kind at a time.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { MAX_STORED_PAGES, summarizeCoverage } from '@/lib/engine/seo/coverage';
import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { crawlMore } from '@/lib/seo/crawl';
import { appendCrawlPages, loadCrawl } from '@/lib/seo/store';
import { loadOwnedSite } from '@/lib/wordpress/site-access';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

const summaryOf = (crawl: NonNullable<Awaited<ReturnType<typeof loadCrawl>>>) => ({
  checkedAt: crawl.checkedAt,
  full: crawl.pages.length >= MAX_STORED_PAGES,
  ...summarizeCoverage(crawl),
});

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;
  const crawl = await loadCrawl(siteId).catch(() => null);
  if (!crawl) return NextResponse.json({ success: false, error: 'NO_CRAWL' }, { status: 409, headers: NO_STORE });
  return NextResponse.json({ success: true, coverage: summaryOf(crawl) }, { headers: NO_STORE });
}

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;

  const limit = await rateLimit(`seo-coverage:${siteId}`, 12, 60 * 60 * 1000);
  if (!limit.ok) return NextResponse.json({ success: false, error: 'RATE_LIMITED' }, { status: 429, headers: NO_STORE });

  const body = await request.json().catch(() => ({}));
  const template = typeof body?.template === 'string' ? body.template : '';
  const crawl = await loadCrawl(siteId).catch(() => null);
  if (!crawl) return NextResponse.json({ success: false, error: 'NO_CRAWL' }, { status: 409, headers: NO_STORE });
  // Only kinds the sitemap listed: the value is compared, never used to build a request.
  if (!crawl.coverage?.templates.some((t) => t.id === template)) {
    return NextResponse.json({ success: false, error: 'UNKNOWN_TEMPLATE' }, { status: 400, headers: NO_STORE });
  }
  if (crawl.pages.length >= MAX_STORED_PAGES) {
    return NextResponse.json({ success: false, error: 'LIMIT_REACHED' }, { status: 409, headers: NO_STORE });
  }

  try {
    const more = await crawlMore(access.site.siteUrl, {
      template,
      have: crawl.pages.map((p) => p.url),
      validate: isPublicUrlResolved,
    });
    const merged = (await appendCrawlPages(siteId, more.pages, MAX_STORED_PAGES)) ?? crawl;
    return NextResponse.json(
      { success: true, added: more.pages.length, remaining: more.remaining, coverage: summaryOf(merged) },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.warn('[seo-geo/coverage] failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ success: false, error: 'CRAWL_FAILED' }, { status: 502, headers: NO_STORE });
  }
}
