// GET  /api/sites/[id]/seo-geo/image-alt                         pages with images that have no alt attribute
// POST /api/sites/[id]/seo-geo/image-alt {action:'draft', path}  describe the page's images, return the checked drafts
// POST /api/sites/[id]/seo-geo/image-alt {action:'apply', ...}   save the reviewed descriptions (each recorded for Undo)
//
// Nothing is written without the person's review. On apply the server re-reads the page and
// only accepts images that are still on it without an alt attribute, with text that passes the checks.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { createWordPressClient } from '@/lib/wordpress/client';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { loadCrawl } from '@/lib/seo/store';
import { fetchSitePage } from '@/lib/seo/page-fetch';
import { altActionId, altApplySchema, altCandidates, checkAlt, findMissingAlt, imageName, stillMissing } from '@/lib/seo/image-alt';
import { describeImage, fetchSiteImage, imageAltAvailable } from '@/lib/seo/image-alt-ai';

export const runtime = 'nodejs';
export const maxDuration = 120;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });
const draftSchema = z.object({ action: z.literal('draft'), path: z.string().min(1).max(500).regex(/^\//) });
const CONCURRENCY = 3;

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;
  const crawl = await loadCrawl(siteId).catch(() => null);
  if (!crawl) return fail('NO_CRAWL', 409);
  return NextResponse.json({ success: true, candidates: altCandidates(crawl.pages).slice(0, 20) }, { headers: NO_STORE });
}

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const body = await request.json().catch(() => null);
  const applying = body?.action === 'apply';
  const access = await loadOwnedSite(siteId, { requireConnection: applying });
  if ('error' in access) return access.error;

  const limit = await rateLimit(`image-alt:${applying ? 'apply' : 'draft'}:${siteId}`, applying ? 30 : 12, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);
  const siteHost = new URL(access.site.siteUrl).host;

  if (!applying) {
    if (!imageAltAvailable()) return fail('AI_UNAVAILABLE', 503);
    const parsed = draftSchema.safeParse(body);
    if (!parsed.success) return fail('INVALID_REQUEST', 400);
    const { path } = parsed.data;
    const page = await fetchSitePage(access.site.siteUrl, path);
    if (!page.ok) return fail(page.error, page.error === 'INVALID_PATH' ? 400 : 502);
    const title = page.html.match(/<title[^>]*>([^<]{0,200})/i)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
    const images = findMissingAlt(page.html, page.url, siteHost);

    const drafts: Array<{ src: string; alt: string; state: 'draft' | 'decorative' | 'unreadable' }> = new Array(images.length);
    let next = 0;
    const worker = async () => {
      while (next < images.length) {
        const index = next++;
        const image = images[index];
        const file = await fetchSiteImage(access.site.siteUrl, image.src);
        if (!file.ok) {
          drafts[index] = { src: image.src, alt: '', state: 'unreadable' };
          continue;
        }
        try {
          const out = await describeImage({ host: siteHost, path, title, context: image.context, bytes: file.bytes, mediaType: file.mediaType });
          const alt = out.decorative ? null : checkAlt(out.alt);
          drafts[index] = out.decorative ? { src: image.src, alt: '', state: 'decorative' } : alt ? { src: image.src, alt, state: 'draft' } : { src: image.src, alt: '', state: 'unreadable' };
        } catch (error) {
          console.warn('[seo-geo/image-alt] describe failed:', error instanceof Error ? error.message : error);
          drafts[index] = { src: image.src, alt: '', state: 'unreadable' };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, images.length) }, worker));
    return NextResponse.json({ success: true, path, images: drafts }, { headers: NO_STORE });
  }

  // ---- apply ----
  const tokenHash = access.tokenHash;
  if (!tokenHash) return fail('WORDPRESS_NOT_CONNECTED', 422);
  const parsed = altApplySchema.safeParse(body);
  if (!parsed.success) return fail('INVALID_REQUEST', 400);
  const { path, items } = parsed.data;

  const page = await fetchSitePage(access.site.siteUrl, path);
  if (!page.ok) return fail(page.error, page.error === 'INVALID_PATH' ? 400 : 502);
  const onPage = new Set(findMissingAlt(page.html, page.url, siteHost).map((image) => image.src));
  const accepted = items
    .map((item) => ({ src: item.src, alt: checkAlt(item.alt) }))
    .filter((item): item is { src: string; alt: string } => item.alt !== null && onPage.has(item.src));
  if (accepted.length === 0) return fail('NOT_ON_PAGE', 422);

  const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash, timeout: 20_000 });
  let results: Awaited<ReturnType<typeof client.applyActions>>['results'] = [];
  try {
    const actions = accepted.map((item, index) => ({ id: altActionId(path, index), type: 'set_image_alt' as const, payload: { url: item.src, alt: item.alt } }));
    const response = await client.applyActions(actions);
    results = response.success ? (response.results ?? []) : [];
  } catch (error) {
    console.warn('[seo-geo/image-alt] connector failed:', error instanceof Error ? error.message : error);
    return fail('CONNECTOR_FAILED', 502);
  }

  const db = getDrizzle();
  const saved: Array<{ src: string; applied: boolean; message: string }> = [];
  for (const [index, item] of accepted.entries()) {
    const id = altActionId(path, index);
    const result = results.find((r) => r.id === id);
    const applied = result?.status === 'applied';
    saved.push({ src: item.src, applied, message: result?.message ?? 'The connector did not answer.' });
    try {
      const now = new Date();
      await db.insert(wordpressActionRuns).values({
        siteId,
        actionId: id,
        actionType: 'set_image_alt',
        title: `Image description for ${imageName(item.src)}`,
        status: applied ? 'applied' : 'skipped',
        risk: 'low',
        autoApplied: false,
        requiresApproval: false,
        inputPayload: { path, src: item.src },
        resultPayload: { message: result?.message ?? '', connectorResult: { status: applied ? 'applied' : 'skipped' } },
        rollbackPayload: applied ? (result?.rollback ?? null) : null,
        verificationOk: applied ? true : null,
        startedAt: now,
        completedAt: now,
      });
    } catch (error) {
      console.warn('[seo-geo/image-alt] run history skipped:', error instanceof Error ? error.message : error);
    }
  }

  // Does the page show it? Page builders and block editors keep their own alt text, so say so rather than assume.
  let stillWithout = new Set<string>();
  const appliedSrcs = saved.filter((s) => s.applied).map((s) => s.src);
  if (appliedSrcs.length > 0) {
    const after = await fetchSitePage(access.site.siteUrl, `${path}${path.includes('?') ? '&' : '?'}gs360_verify=${Date.now()}`);
    stillWithout = after.ok ? stillMissing(after.html, after.url, siteHost, appliedSrcs) : new Set(appliedSrcs);
  }
  return NextResponse.json(
    { success: true, saved: saved.map((s) => ({ ...s, shownOnPage: s.applied && !stillWithout.has(s.src) })) },
    { headers: NO_STORE },
  );
}
