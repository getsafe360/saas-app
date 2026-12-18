// GET  /api/sites/[id]/seo-geo/page-cards               pages without a featured image that could get their own share image
// GET  /api/sites/[id]/seo-geo/page-cards?preview=ID     that page's card as a PNG (what would be added)
// POST /api/sites/[id]/seo-geo/page-cards {action:'create', confirm:true, postIds?}   draw the cards and add them (recorded for Undo)
//
// Nothing changes without the owner's confirmation. The featured image and the page content are never touched.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { createWordPressClient } from '@/lib/wordpress/client';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { chunk, createSchema, pageCardParams, pageCardsState, pickPages, worthShowing, PAGE_CARDS_ACTION_ID } from '@/lib/seo/page-cards';
import { renderPageCard } from '@/lib/seo/share-card';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });

export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;
  const hidden = NextResponse.json({ success: true, show: false, canChange: false, socialTagsOn: false, count: 0, pages: [] }, { headers: NO_STORE });
  if (!access.tokenHash) return hidden;
  try {
    const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash: access.tokenHash, timeout: 10_000 });
    const [pull, capabilities] = await Promise.all([client.pull(), client.getCapabilities()]);
    const state = pageCardsState(pull.seo);

    const preview = new URL(request.url).searchParams.get('preview');
    if (preview !== null) {
      const limit = await rateLimit(`page-cards-preview:${siteId}`, 60, 60 * 60 * 1000);
      if (!limit.ok) return fail('RATE_LIMITED', 429);
      const page = state.candidates.find((c) => String(c.id) === preview);
      if (!page) return fail('NOT_FOUND', 404);
      const png = await renderPageCard(pageCardParams(page, pull.seo?.brand, access.site.siteUrl));
      return new NextResponse(Buffer.from(png.data, 'base64'), { headers: { 'Content-Type': png.mime, ...NO_STORE } });
    }

    return NextResponse.json(
      {
        success: true,
        show: worthShowing(state),
        canChange: Boolean(capabilities.capabilities?.pageSocialImages),
        socialTagsOn: state.socialTagsOn,
        count: state.count,
        pages: pickPages(state.candidates).map((c) => ({ id: c.id, title: c.title })),
      },
      { headers: NO_STORE },
    );
  } catch {
    return hidden;
  }
}

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId, { requireConnection: true });
  if ('error' in access) return access.error;
  const tokenHash = access.tokenHash;
  if (!tokenHash) return fail('WORDPRESS_NOT_CONNECTED', 422);
  const body = createSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail('CONFIRM_REQUIRED', 400);

  const limit = await rateLimit(`page-cards:${siteId}`, 10, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);

  const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash, timeout: 30_000 });
  let state;
  let brand;
  try {
    const [pull, capabilities] = await Promise.all([client.pull(), client.getCapabilities()]);
    if (!capabilities.capabilities?.pageSocialImages) return fail('CONNECTOR_UPDATE', 422);
    state = pageCardsState(pull.seo);
    brand = pull.seo?.brand;
  } catch {
    return fail('CONNECTOR_UNREACHABLE', 502);
  }
  if (!state.socialTagsOn) return fail('SOCIAL_TAGS_OFF', 422);
  const pages = pickPages(state.candidates, body.data.postIds);
  if (pages.length === 0) return fail('NOTHING_TO_DO', 422);

  // Drawn here, added by the connector five at a time. A batch that fails does not undo the ones before it.
  const created: number[] = [];
  let failedBatches = 0;
  for (const batch of chunk(pages)) {
    try {
      const images = await Promise.all(
        batch.map(async (page) => ({ postId: page.id, image: await renderPageCard(pageCardParams(page, brand, access.site.siteUrl)) })),
      );
      const response = await client.applyActions([{ id: PAGE_CARDS_ACTION_ID, type: 'set_page_social_images', payload: { images } }]);
      const result = response.success ? response.results?.find((r) => r.id === PAGE_CARDS_ACTION_ID) : undefined;
      if (result?.status !== 'applied') {
        failedBatches++;
        continue;
      }
      // The undo names exactly the pages that got a card.
      const removed = (result.rollback as { payload?: { remove?: unknown } } | null | undefined)?.payload?.remove;
      const made = Array.isArray(removed) ? removed.filter((n): n is number => Number.isInteger(n)) : batch.map((p) => p.id);
      created.push(...made);
      try {
        const now = new Date();
        await getDrizzle().insert(wordpressActionRuns).values({
          siteId,
          actionId: PAGE_CARDS_ACTION_ID,
          actionType: 'set_page_social_images',
          title: `Social image for ${made.length} page${made.length === 1 ? '' : 's'}`,
          status: 'applied',
          risk: 'low',
          autoApplied: false,
          requiresApproval: true,
          inputPayload: { confirmed: true, postIds: made },
          resultPayload: { message: result.message ?? '', connectorResult: { status: 'applied' } },
          rollbackPayload: result.rollback ?? null,
          verificationOk: true,
          startedAt: now,
          completedAt: now,
        });
      } catch (error) {
        console.warn('[seo-geo/page-cards] run history skipped:', error instanceof Error ? error.message : error);
      }
    } catch (error) {
      failedBatches++;
      console.warn('[seo-geo/page-cards] batch failed:', error instanceof Error ? error.message : error);
    }
  }
  if (created.length === 0) return fail('CONNECTOR_FAILED', 502);
  return NextResponse.json({ success: true, created: created.length, failedBatches }, { headers: NO_STORE });
}
