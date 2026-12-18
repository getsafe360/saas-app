// GET  /api/sites/[id]/seo-geo/indexnow                      is the site telling search engines about changed pages yet?
// POST /api/sites/[id]/seo-geo/indexnow {action:'turn_on', confirm:true}   tell search engines about changed pages (recorded for Undo)
//
// Nothing changes, and nothing is sent anywhere, without the owner's confirmation.
// After the change the connector is read again to confirm the setting.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { createWordPressClient } from '@/lib/wordpress/client';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { INDEXNOW_ACTION_ID, indexNowState, turnOnSchema, worthShowing } from '@/lib/seo/indexnow';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;
  const hidden = NextResponse.json({ success: true, show: false, live: true, canChange: false }, { headers: NO_STORE });
  if (!access.tokenHash) return hidden;
  try {
    const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash: access.tokenHash, timeout: 10_000 });
    const [pull, capabilities] = await Promise.all([client.pull(), client.getCapabilities()]);
    const state = indexNowState(pull.seo);
    return NextResponse.json(
      { success: true, show: worthShowing(state), live: state.live, canChange: Boolean(capabilities.capabilities?.indexNow) },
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
  if (!turnOnSchema.safeParse(await request.json().catch(() => null)).success) return fail('CONFIRM_REQUIRED', 400);

  const limit = await rateLimit(`indexnow:${siteId}`, 10, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);

  const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash, timeout: 15_000 });
  try {
    const capabilities = await client.getCapabilities();
    if (!capabilities.capabilities?.indexNow) return fail('CONNECTOR_UPDATE', 422);
  } catch {
    return fail('CONNECTOR_UNREACHABLE', 502);
  }

  let result;
  try {
    const response = await client.applyActions([{ id: INDEXNOW_ACTION_ID, type: 'set_indexnow', payload: { enabled: true } }]);
    result = response.success ? response.results?.find((r) => r.id === INDEXNOW_ACTION_ID) : undefined;
  } catch (error) {
    console.warn('[seo-geo/indexnow] connector failed:', error instanceof Error ? error.message : error);
    return fail('CONNECTOR_FAILED', 502);
  }
  const applied = result?.status === 'applied';
  if (!applied && result?.status !== 'skipped') return fail('CONNECTOR_FAILED', 502);

  if (applied) {
    try {
      const now = new Date();
      await getDrizzle().insert(wordpressActionRuns).values({
        siteId,
        actionId: INDEXNOW_ACTION_ID,
        actionType: 'set_indexnow',
        title: 'Tell search engines about changed pages (IndexNow)',
        status: 'applied',
        risk: 'low',
        autoApplied: false,
        requiresApproval: true,
        inputPayload: { confirmed: true },
        resultPayload: { message: result?.message ?? '', connectorResult: { status: 'applied' } },
        rollbackPayload: result?.rollback ?? null,
        verificationOk: true,
        startedAt: now,
        completedAt: now,
      });
    } catch (error) {
      console.warn('[seo-geo/indexnow] run history skipped:', error instanceof Error ? error.message : error);
    }
  }

  // The setting as the site reports it now.
  let on: boolean | null = null;
  try {
    on = indexNowState((await client.pull()).seo).on === true;
  } catch {
    on = null;
  }
  return NextResponse.json({ success: true, applied, on }, { headers: NO_STORE });
}
