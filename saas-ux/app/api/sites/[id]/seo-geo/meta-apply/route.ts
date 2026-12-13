// POST /api/sites/[id]/seo-geo/meta-apply   { items: [{ path, title, description }] }
//
// Writes the titles and descriptions a person reviewed. Each page is its own
// change in the Applied changes list, so each can be undone on its own.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { createWordPressClient } from '@/lib/wordpress/client';
import { metaActionRequest, metaApplySchema, metaActionId } from '@/lib/seo/meta-draft';
import { loadOwnedSite } from '@/lib/wordpress/site-access';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId, { requireConnection: true });
  if ('error' in access) return access.error;
  const tokenHash = access.tokenHash;
  if (!tokenHash) return NextResponse.json({ success: false, error: 'WORDPRESS_NOT_CONNECTED' }, { status: 422, headers: NO_STORE });

  const limit = await rateLimit(`meta-apply:${siteId}`, 30, 60 * 60 * 1000);
  if (!limit.ok) return NextResponse.json({ success: false, error: 'RATE_LIMITED' }, { status: 429, headers: NO_STORE });

  const parsed = metaApplySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: 'INVALID_ITEMS' }, { status: 400, headers: NO_STORE });

  // One entry per page: a repeated path would make two runs share one id.
  const items = [...new Map(parsed.data.items.map((item) => [item.path, item])).values()];
  const requests = items.map(metaActionRequest);

  const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash, timeout: 20_000 });
  let response;
  try {
    response = await client.applyActions(requests);
  } catch (error) {
    console.warn('[seo-geo/meta-apply] connector failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ success: false, error: 'CONNECTOR_FAILED' }, { status: 502, headers: NO_STORE });
  }

  const results = items.map((item) => {
    const result = response.results?.find((r) => r.id === metaActionId(item.path));
    const applied = response.success && result?.status === 'applied';
    return { path: item.path, applied, message: result?.message ?? 'The connector did not answer for this page.', rollback: applied ? (result?.rollback ?? null) : null };
  });

  // Applied changes list and Undo read these runs; a failure here must not hide that the pages changed.
  try {
    const now = new Date();
    await getDrizzle()
      .insert(wordpressActionRuns)
      .values(
        results.map((r) => ({
          siteId,
          actionId: metaActionId(r.path),
          actionType: 'set_seo_meta' as const,
          title: `Title and description for ${r.path}`,
          status: r.applied ? ('applied' as const) : ('skipped' as const),
          risk: 'low' as const,
          autoApplied: false,
          requiresApproval: false,
          // No finding id: the list then shows this run's own title, which names the page.
          inputPayload: { path: r.path },
          resultPayload: { message: r.message, connectorResult: { status: r.applied ? 'applied' : 'skipped' } },
          rollbackPayload: r.rollback,
          verificationOk: r.applied ? true : null,
          startedAt: now,
          completedAt: now,
        })),
      );
  } catch (error) {
    console.warn('[seo-geo/meta-apply] run history skipped:', error instanceof Error ? error.message : error);
  }

  return NextResponse.json(
    { success: true, applied: results.filter((r) => r.applied).length, results: results.map(({ rollback, ...rest }) => rest) },
    { headers: NO_STORE },
  );
}
