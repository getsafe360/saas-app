// POST /api/sites/[id]/seo-geo/orphan-pages   which pages does no other page link to?
//
// Read-only. Reads every page the sitemap lists (small sites only, so the answer is exact),
// collects the links between them and reports pages nothing links to, with related pages that
// could link to each. Nothing on the site is changed.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { listSitemapPages } from '@/lib/seo/crawl';
import { fetchSitePage } from '@/lib/seo/page-fetch';
import { findOrphans, MAX_PAGES, pathKey, readPage, type ReadPage } from '@/lib/seo/orphan-pages';

export const runtime = 'nodejs';
export const maxDuration = 120;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });
const CONCURRENCY = 6;
const BUDGET_MS = 90_000;

export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;

  const limit = await rateLimit(`orphan-pages:${siteId}`, 6, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);

  const siteUrl = access.site.siteUrl;
  const listed = await listSitemapPages(siteUrl, { validate: isPublicUrlResolved });
  if (listed.status === 'error') return fail('SITE_UNREACHABLE', 502);
  if (listed.status === 'missing') return fail('NO_SITEMAP', 409);

  // The home page links most pages and is read too, even though it is never reported.
  const paths = [...new Set(['/', ...listed.urls.map((url) => pathKey(url, siteUrl)).filter((p): p is string => Boolean(p))])];
  if (paths.length > MAX_PAGES) {
    return NextResponse.json({ success: true, tooLarge: true, total: paths.length, max: MAX_PAGES }, { headers: NO_STORE });
  }

  const pages: ReadPage[] = [];
  let failed = 0;
  const stopAt = Date.now() + BUDGET_MS;
  let next = 0;
  const worker = async () => {
    while (next < paths.length && Date.now() < stopAt) {
      const path = paths[next++];
      const fetched = await fetchSitePage(siteUrl, path);
      const read = fetched.ok ? readPage(fetched.html, fetched.url) : null;
      if (read) pages.push(read);
      else failed += 1;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, paths.length) }, worker));
  const unread = paths.length - pages.length;
  // With pages unread, "nothing links here" may be wrong: the link could sit on a page we missed.
  if (unread > 0) return NextResponse.json({ success: true, incomplete: true, checked: pages.length, total: paths.length, failed }, { headers: NO_STORE });

  return NextResponse.json({ success: true, checked: pages.length, orphans: findOrphans(pages) }, { headers: NO_STORE });
}
