// GET  /api/sites/[id]/seo-geo/attachment-pages                      do media files have their own thin pages?
// POST /api/sites/[id]/seo-geo/attachment-pages {action:'turn_off', confirm:true}   switch them off (recorded for Undo)
//
// WordPress 6.4 and newer have a core setting for media pages; sites that upgraded keep them on.
// Nothing changes without the owner's confirmation, since a gallery or a theme may link to them.
// After the change the connector is read again to confirm the setting.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { createWordPressClient } from '@/lib/wordpress/client';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { ATTACHMENT_PAGES_ACTION_ID, attachmentPagesState, turnOffSchema, worthShowing } from '@/lib/seo/attachment-pages';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;
  const hidden = NextResponse.json({ success: true, show: false, mediaCount: 0, canChange: false }, { headers: NO_STORE });
  if (!access.tokenHash) return hidden;
  try {
    const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash: access.tokenHash, timeout: 10_000 });
    const [pull, capabilities] = await Promise.all([client.pull(), client.getCapabilities()]);
    const state = attachmentPagesState(pull.seo);
    return NextResponse.json(
      { success: true, show: worthShowing(state), mediaCount: state.mediaCount, canChange: Boolean(capabilities.capabilities?.attachmentPages) },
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
  if (!turnOffSchema.safeParse(await request.json().catch(() => null)).success) return fail('CONFIRM_REQUIRED', 400);

  const limit = await rateLimit(`attachment-pages:${siteId}`, 10, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);

  const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash, timeout: 15_000 });
  try {
    const capabilities = await client.getCapabilities();
    if (!capabilities.capabilities?.attachmentPages) return fail('CONNECTOR_UPDATE', 422);
  } catch {
    return fail('CONNECTOR_UNREACHABLE', 502);
  }

  let result;
  try {
    const response = await client.applyActions([{ id: ATTACHMENT_PAGES_ACTION_ID, type: 'set_attachment_pages', payload: { enabled: false } }]);
    result = response.success ? response.results?.find((r) => r.id === ATTACHMENT_PAGES_ACTION_ID) : undefined;
  } catch (error) {
    console.warn('[seo-geo/attachment-pages] connector failed:', error instanceof Error ? error.message : error);
    return fail('CONNECTOR_FAILED', 502);
  }
  const applied = result?.status === 'applied';
  if (!applied && result?.status !== 'skipped') return fail('CONNECTOR_FAILED', 502);

  if (applied) {
    try {
      const now = new Date();
      await getDrizzle().insert(wordpressActionRuns).values({
        siteId,
        actionId: ATTACHMENT_PAGES_ACTION_ID,
        actionType: 'set_attachment_pages',
        title: 'Switch off media file pages',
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
      console.warn('[seo-geo/attachment-pages] run history skipped:', error instanceof Error ? error.message : error);
    }
  }

  // The setting as the site reports it now.
  let off: boolean | null = null;
  try {
    off = attachmentPagesState((await client.pull()).seo).on === false;
  } catch {
    off = null;
  }
  return NextResponse.json({ success: true, applied, off }, { headers: NO_STORE });
}
