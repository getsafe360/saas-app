// POST /api/sites/[id]/seo-geo/link-check {action:'scan'}   check the internal links on a few crawled pages
// POST /api/sites/[id]/seo-geo/link-check {action:'apply', redirects:[{from,to}]}   add reviewed 301s (each recorded for Undo)
//
// Read-only until the person chooses a target for a broken address. On apply the server checks
// again that the old address is still a 404 and that the new one answers, so nothing is redirected
// that has come back or that leads nowhere. The plugin adds the 301 only while the address is missing.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { pickAcrossTemplates } from '@/lib/engine/seo/coverage';
import { createWordPressClient } from '@/lib/wordpress/client';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { loadCrawl } from '@/lib/seo/store';
import { fetchSitePage } from '@/lib/seo/page-fetch';
import {
  extractLinks,
  MAX_LINKS_TOTAL,
  MAX_PAGES,
  pathOf,
  redirectActionId,
  redirectApplySchema,
  suggestTargets,
  summarize,
  verdictOf,
  type FoundLink,
  type TargetOption,
} from '@/lib/seo/link-check';
import { checkLink, checkLinks } from '@/lib/seo/link-check-run';

export const runtime = 'nodejs';
export const maxDuration = 120;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });
const scanSchema = z.object({ action: z.literal('scan') });

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const body = await request.json().catch(() => null);
  const applying = body?.action === 'apply';
  const access = await loadOwnedSite(siteId, { requireConnection: applying });
  if ('error' in access) return access.error;

  const limit = await rateLimit(`link-check:${applying ? 'apply' : 'scan'}:${siteId}`, applying ? 30 : 6, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);
  const siteUrl = access.site.siteUrl;
  const siteHost = new URL(siteUrl).host;

  if (!applying) {
    if (!scanSchema.safeParse(body).success) return fail('INVALID_REQUEST', 400);
    const crawl = await loadCrawl(siteId).catch(() => null);
    if (!crawl) return fail('NO_CRAWL', 409);

    const home = crawl.pages.find((page) => page.isHome)?.url;
    const others = pickAcrossTemplates(
      crawl.pages.filter((page) => !page.isHome && !page.noindex).map((page) => page.url),
      MAX_PAGES - (home ? 1 : 0),
    );
    const chosen = [...(home ? [home] : []), ...others].slice(0, MAX_PAGES);

    const pages: Array<{ path: string; links: FoundLink[] }> = [];
    await Promise.all(
      chosen.map(async (url) => {
        const path = pathOf(url);
        const page = await fetchSitePage(siteUrl, path);
        if (page.ok) pages.push({ path, links: extractLinks(page.html, page.url, siteHost) });
      }),
    );
    if (pages.length === 0) return fail('SITE_UNREACHABLE', 502);
    pages.sort((a, b) => chosen.findIndex((u) => pathOf(u) === a.path) - chosen.findIndex((u) => pathOf(u) === b.path));

    const unique = [...new Set(pages.flatMap((page) => page.links.map((link) => link.url)))].slice(0, MAX_LINKS_TOTAL);
    const allowed = new Set(unique);
    const trimmed = pages.map((page) => ({ path: page.path, links: page.links.filter((link) => allowed.has(link.url)) }));
    const results = await checkLinks(unique, siteHost, 70_000);
    const summary = summarize(trimmed, results);

    const targets: TargetOption[] = crawl.pages
      .filter((page) => !page.noindex)
      .map((page) => ({ path: pathOf(page.url), title: page.title }));
    const suggestions: Record<string, TargetOption[]> = {};
    for (const problem of summary.problems) {
      if (problem.kind === 'broken' && !problem.path.includes('?')) suggestions[problem.path] = suggestTargets(problem.path, targets);
    }
    return NextResponse.json({ success: true, pages: trimmed.map((page) => page.path), summary, suggestions }, { headers: NO_STORE });
  }

  // ---- apply ----
  const tokenHash = access.tokenHash;
  if (!tokenHash) return fail('WORDPRESS_NOT_CONNECTED', 422);
  const parsed = redirectApplySchema.safeParse(body);
  if (!parsed.success || parsed.data.redirects.some((r) => r.from.includes('?'))) return fail('INVALID_REQUEST', 400);

  type Outcome = { from: string; to: string; applied: boolean; reason: 'NOT_BROKEN' | 'BAD_TARGET' | 'CONNECTOR_FAILED' | null; message: string };
  const outcomes: Outcome[] = [];
  const ready: Array<{ from: string; to: string }> = [];
  for (const { from, to } of parsed.data.redirects) {
    const [before, target] = await Promise.all([checkLink(new URL(from, siteUrl).toString(), siteHost), checkLink(new URL(to, siteUrl).toString(), siteHost)]);
    if (verdictOf(before) !== 'broken') {
      outcomes.push({ from, to, applied: false, reason: 'NOT_BROKEN', message: '' });
    } else if (verdictOf(target) !== 'ok' && verdictOf(target) !== 'redirect') {
      outcomes.push({ from, to, applied: false, reason: 'BAD_TARGET', message: '' });
    } else {
      ready.push({ from, to });
    }
  }

  if (ready.length > 0) {
    const client = createWordPressClient({ siteUrl, tokenHash, timeout: 20_000 });
    let results: Awaited<ReturnType<typeof client.applyActions>>['results'] = [];
    try {
      const response = await client.applyActions(ready.map((r) => ({ id: redirectActionId(r.from), type: 'set_redirect' as const, payload: { from: r.from, to: r.to } })));
      results = response.success ? (response.results ?? []) : [];
    } catch (error) {
      console.warn('[seo-geo/link-check] connector failed:', error instanceof Error ? error.message : error);
    }
    const db = getDrizzle();
    for (const r of ready) {
      const id = redirectActionId(r.from);
      const result = results.find((x) => x.id === id);
      const applied = result?.status === 'applied';
      outcomes.push({ from: r.from, to: r.to, applied, reason: applied ? null : 'CONNECTOR_FAILED', message: result?.message ?? '' });
      try {
        const now = new Date();
        await db.insert(wordpressActionRuns).values({
          siteId,
          actionId: id,
          actionType: 'set_redirect',
          title: `Redirect ${r.from} to ${r.to}`,
          status: applied ? 'applied' : 'skipped',
          risk: 'low',
          autoApplied: false,
          requiresApproval: false,
          inputPayload: { from: r.from, to: r.to },
          resultPayload: { message: result?.message ?? '', connectorResult: { status: applied ? 'applied' : 'skipped' } },
          rollbackPayload: applied ? (result?.rollback ?? null) : null,
          verificationOk: applied ? true : null,
          startedAt: now,
          completedAt: now,
        });
      } catch (error) {
        console.warn('[seo-geo/link-check] run history skipped:', error instanceof Error ? error.message : error);
      }
    }
  }
  if (!outcomes.some((o) => o.applied)) {
    return NextResponse.json({ success: false, error: outcomes[0]?.reason ?? 'CONNECTOR_FAILED', outcomes }, { status: 422, headers: NO_STORE });
  }
  return NextResponse.json({ success: true, outcomes }, { headers: NO_STORE });
}
