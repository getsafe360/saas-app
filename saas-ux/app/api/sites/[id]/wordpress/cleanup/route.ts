// app/api/sites/[id]/wordpress/cleanup/route.ts
//
// GET: the plugins and themes this site has installed but does not use (connector 1.47+).
// POST: deletes the ones the person picked. The choice is checked against the connector's
// own list again here, and again on the site, so only unused items can ever be deleted.

import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { sites } from '@/lib/db/schema/sites/sites';
import { requireSiteOwner } from '@/lib/auth/site-access';
import { rateLimit } from '@/lib/api/rate-limit';
import { createWordPressClient } from '@/lib/wordpress/client';
import { parseWordPressAudit } from '@/lib/wordpress/audit-types';
import { cleanupCandidates } from '@/lib/wordpress/cleanup';
import type { WordPressConnectorActionRequest } from '@/lib/wordpress/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function connectedClient(siteId: string) {
  const [site] = await db
    .select({
      siteUrl: sites.siteUrl,
      tokenHash: sites.tokenHash,
      wordpressConnection: sites.wordpressConnection,
      isConnected: sites.isConnected,
      connectionStatus: sites.connectionStatus,
    })
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);
  if (!site) return null;
  const tokenHash = site.tokenHash || ((site.wordpressConnection as { tokenHash?: string } | null)?.tokenHash ?? null);
  if (!tokenHash || !site.isConnected || site.connectionStatus !== 'connected') return null;
  return createWordPressClient({ siteUrl: site.siteUrl, tokenHash, timeout: 25000 });
}

export async function GET(_request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const access = await requireSiteOwner(id);
  if (!access.ok) return access.response;

  const client = await connectedClient(id);
  if (!client) return NextResponse.json({ ok: false, error: 'WORDPRESS_NOT_CONNECTED' }, { status: 422 });

  try {
    const audit = parseWordPressAudit(await client.audit());
    return NextResponse.json({ ok: true, ...cleanupCandidates(audit) }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false, error: 'SITE_UNREACHABLE' }, { status: 502 });
  }
}

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').slice(0, 50) : [];

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const access = await requireSiteOwner(id);
  if (!access.ok) return access.response;

  const limit = await rateLimit(`wp-cleanup:${id}`, 10, 60 * 60 * 1000);
  if (!limit.ok) return NextResponse.json({ ok: false, error: 'RATE_LIMITED', resetAt: limit.resetAt }, { status: 429 });

  const body = await request.json().catch(() => ({}));
  const client = await connectedClient(id);
  if (!client) return NextResponse.json({ ok: false, error: 'WORDPRESS_NOT_CONNECTED' }, { status: 422 });

  let candidates;
  try {
    candidates = cleanupCandidates(parseWordPressAudit(await client.audit()));
  } catch {
    return NextResponse.json({ ok: false, error: 'SITE_UNREACHABLE' }, { status: 502 });
  }

  // Only what the site itself lists as unused can be named, whatever the browser sent.
  const allowedPlugins = new Set(candidates.plugins.map((p) => p.file));
  const allowedThemes = new Set(candidates.themes.map((t) => t.slug));
  const plugins = names(body?.plugins).filter((file) => allowedPlugins.has(file));
  const themes = names(body?.themes).filter((slug) => allowedThemes.has(slug));
  if (plugins.length === 0 && themes.length === 0) {
    return NextResponse.json({ ok: false, error: 'NOTHING_TO_REMOVE' }, { status: 400 });
  }

  const stamp = Date.now().toString(36);
  const actions: WordPressConnectorActionRequest[] = [];
  if (plugins.length > 0) actions.push({ id: `cleanup-plugins-${stamp}`, type: 'delete_plugins', payload: { plugins } });
  if (themes.length > 0) actions.push({ id: `cleanup-themes-${stamp}`, type: 'delete_themes', payload: { themes } });

  try {
    const response = await client.applyActions(actions);
    const results = (response.results ?? []).map((result) => ({
      type: result.type,
      status: result.status,
      message: result.message,
      pendingApproval: Boolean((result as { pendingApproval?: boolean }).pendingApproval),
    }));
    return NextResponse.json({ ok: true, results });
  } catch {
    return NextResponse.json({ ok: false, error: 'SITE_UNREACHABLE' }, { status: 502 });
  }
}
