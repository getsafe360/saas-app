// GET  /api/sites/[id]/seo-geo/search-visibility                    is WordPress set to discourage search engines?
// POST /api/sites/[id]/seo-geo/search-visibility {action:'show', confirm:true}   switch that off (recorded for Undo)
//
// Nothing changes without the owner's confirmation that the site is live: a staging site is
// hidden on purpose. After the change, robots.txt is read again to say whether search engines
// are let in (a page cache or CDN may still serve the old file for a while).

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { fetchFollowingSafely } from '@/lib/net/safeFetch';
import { createWordPressClient } from '@/lib/wordpress/client';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { blockedSearchBots, SEARCH_VISIBILITY_ACTION_ID, showSiteSchema } from '@/lib/seo/search-visibility';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });

async function robotsOpen(siteUrl: string): Promise<boolean | null> {
  try {
    const url = new URL('/robots.txt', siteUrl);
    url.searchParams.set('gs360_verify', String(Date.now()));
    const response = await fetchFollowingSafely(url.toString(), {
      timeoutMs: 10_000,
      validate: isPublicUrlResolved,
      headers: { Accept: 'text/plain', 'User-Agent': 'GetSafe360-WordPressVerifier/1.0' },
    });
    if (!response.ok) return null;
    return blockedSearchBots(await response.text()).length === 0;
  } catch {
    return null;
  }
}

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;
  const hiddenFalse = NextResponse.json({ success: true, hidden: false, canChange: false }, { headers: NO_STORE });
  if (!access.tokenHash) return hiddenFalse;
  try {
    const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash: access.tokenHash, timeout: 10_000 });
    const [pull, capabilities] = await Promise.all([client.pull(), client.getCapabilities()]);
    return NextResponse.json(
      { success: true, hidden: pull.seo?.searchVisible === false, canChange: Boolean(capabilities.capabilities?.searchVisibility) },
      { headers: NO_STORE },
    );
  } catch {
    return hiddenFalse;
  }
}

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId, { requireConnection: true });
  if ('error' in access) return access.error;
  const tokenHash = access.tokenHash;
  if (!tokenHash) return fail('WORDPRESS_NOT_CONNECTED', 422);
  if (!showSiteSchema.safeParse(await request.json().catch(() => null)).success) return fail('CONFIRM_REQUIRED', 400);

  const limit = await rateLimit(`search-visibility:${siteId}`, 10, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);

  const siteUrl = access.site.siteUrl;
  const client = createWordPressClient({ siteUrl, tokenHash, timeout: 15_000 });
  try {
    const capabilities = await client.getCapabilities();
    if (!capabilities.capabilities?.searchVisibility) return fail('CONNECTOR_UPDATE', 422);
  } catch {
    return fail('CONNECTOR_UNREACHABLE', 502);
  }

  let result;
  try {
    const response = await client.applyActions([{ id: SEARCH_VISIBILITY_ACTION_ID, type: 'set_search_visibility', payload: { visible: true } }]);
    result = response.success ? response.results?.find((r) => r.id === SEARCH_VISIBILITY_ACTION_ID) : undefined;
  } catch (error) {
    console.warn('[seo-geo/search-visibility] connector failed:', error instanceof Error ? error.message : error);
    return fail('CONNECTOR_FAILED', 502);
  }
  const applied = result?.status === 'applied';
  if (!applied && result?.status !== 'skipped') return fail('CONNECTOR_FAILED', 502);

  if (applied) {
    try {
      const now = new Date();
      await getDrizzle().insert(wordpressActionRuns).values({
        siteId,
        actionId: SEARCH_VISIBILITY_ACTION_ID,
        actionType: 'set_search_visibility',
        title: 'Let search engines see the site',
        status: 'applied',
        risk: 'medium',
        autoApplied: false,
        requiresApproval: true,
        inputPayload: { confirmedLive: true },
        resultPayload: { message: result?.message ?? '', connectorResult: { status: 'applied' } },
        rollbackPayload: result?.rollback ?? null,
        verificationOk: true,
        startedAt: now,
        completedAt: now,
      });
    } catch (error) {
      console.warn('[seo-geo/search-visibility] run history skipped:', error instanceof Error ? error.message : error);
    }
  }
  return NextResponse.json({ success: true, applied, robotsOpen: applied ? await robotsOpen(siteUrl) : null }, { headers: NO_STORE });
}
