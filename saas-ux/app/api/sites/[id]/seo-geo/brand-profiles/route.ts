// GET  /api/sites/[id]/seo-geo/brand-profiles                    profile links the home page shows, and the ones stored
// POST /api/sites/[id]/seo-geo/brand-profiles {action:'apply', urls}   add the reviewed profiles to the Organization markup
//
// Only addresses of known networks reduced to a profile are accepted, and the stored list is
// kept and extended, never replaced. After saving, the home page is read again to say whether it
// carries them. The plugin skips the change when an SEO plugin writes the Organization markup.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { createWordPressClient } from '@/lib/wordpress/client';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { fetchSitePage } from '@/lib/seo/page-fetch';
import { acceptProfiles, extractProfiles, mergeSameAs, organizationSameAs, profilesApplySchema, type Profile } from '@/lib/seo/brand-profiles';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });
const ACTION_ID = 'seo-brand-profiles';

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;
  const hidden = NextResponse.json({ success: true, available: false }, { headers: NO_STORE });
  if (!access.tokenHash) return hidden;
  try {
    const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash: access.tokenHash, timeout: 10_000 });
    const [pull, capabilities] = await Promise.all([client.pull(), client.getCapabilities()]);
    // An SEO plugin writes its own Organization markup; a second one would duplicate it.
    if (!pull.seo || pull.seo.seoPlugin !== null || !capabilities.capabilities?.schemaGaps) return hidden;
    const page = await fetchSitePage(access.site.siteUrl, '/');
    const stored = pull.seo.schemaSameAs ?? [];
    const onPage: string[] = page.ok ? organizationSameAs(page.html) : [];
    const known = new Set([...stored, ...onPage].map((u) => u.toLowerCase().replace(/\/+$/, '')));
    const found: Profile[] = page.ok ? extractProfiles(page.html).filter((p) => !known.has(p.url.toLowerCase())) : [];
    return NextResponse.json(
      { success: true, available: true, stored, found, needsOrganization: !pull.seo.schemaTypes.includes('Organization'), updateNeeded: pull.seo.schemaSameAs === undefined },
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
  const parsed = profilesApplySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail('INVALID_REQUEST', 400);
  const urls = acceptProfiles(parsed.data.urls);
  if (urls.length === 0) return fail('NO_PROFILES', 422);

  const limit = await rateLimit(`brand-profiles:${siteId}`, 12, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);

  const siteUrl = access.site.siteUrl;
  const client = createWordPressClient({ siteUrl, tokenHash, timeout: 15_000 });
  let result;
  let sameAs: string[];
  try {
    const [pull, capabilities] = await Promise.all([client.pull(), client.getCapabilities()]);
    if (!capabilities.capabilities?.schemaGaps || pull.seo?.schemaSameAs === undefined) return fail('CONNECTOR_UPDATE', 422);
    if (pull.seo.seoPlugin !== null) return fail('SEO_PLUGIN', 422);
    // The connector replaces what it stores: send back what it has, plus the new profiles.
    const types = [...new Set([...pull.seo.schemaTypes.filter((t) => t === 'Organization' || t === 'WebSite'), 'Organization'])];
    sameAs = mergeSameAs(pull.seo.schemaSameAs, urls);
    const response = await client.applyActions([{ id: ACTION_ID, type: 'set_schema', payload: { types: types as Array<'Organization' | 'WebSite'>, sameAs } }]);
    result = response.success ? response.results?.find((r) => r.id === ACTION_ID) : undefined;
  } catch (error) {
    console.warn('[seo-geo/brand-profiles] connector failed:', error instanceof Error ? error.message : error);
    return fail('CONNECTOR_FAILED', 502);
  }
  const applied = result?.status === 'applied';
  if (!applied) return fail(result?.status === 'skipped' ? 'SEO_PLUGIN' : 'CONNECTOR_FAILED', result?.status === 'skipped' ? 422 : 502);

  try {
    const now = new Date();
    await getDrizzle().insert(wordpressActionRuns).values({
      siteId,
      actionId: ACTION_ID,
      actionType: 'set_schema',
      title: `Brand profiles (${urls.length}) in the Organization markup`,
      status: 'applied',
      risk: 'low',
      autoApplied: false,
      requiresApproval: false,
      inputPayload: { urls },
      resultPayload: { message: result?.message ?? '', connectorResult: { status: 'applied' } },
      rollbackPayload: result?.rollback ?? null,
      verificationOk: true,
      startedAt: now,
      completedAt: now,
    });
  } catch (error) {
    console.warn('[seo-geo/brand-profiles] run history skipped:', error instanceof Error ? error.message : error);
  }

  // Does the home page carry them? A page cache may still serve the old page.
  const after = await fetchSitePage(siteUrl, `/?gs360_verify=${Date.now()}`);
  const carried = after.ok ? new Set(organizationSameAs(after.html).map((u) => u.toLowerCase())) : null;
  const onPage = carried ? urls.every((u) => carried.has(u.toLowerCase())) : null;
  return NextResponse.json({ success: true, added: urls, total: sameAs.length, onPage }, { headers: NO_STORE });
}
