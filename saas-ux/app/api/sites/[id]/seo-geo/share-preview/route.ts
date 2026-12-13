// app/api/sites/[id]/seo-geo/share-preview/route.ts
//
// GET ?path=/about: how a link to that page of the site looks when shared
// (title, description, picture, with the fallbacks platforms apply), and what is
// wrong with it. Fetches the page and its share image like a crawler would.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { parseSharePreview, withImageCheck, type ShareImageCheck } from '@/lib/engine/seo/share-preview';
import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { fetchFollowingSafely } from '@/lib/net/safeFetch';
import { loadOwnedSite } from '@/lib/wordpress/site-access';

export const runtime = 'nodejs';
export const maxDuration = 30;

const NO_STORE = { 'Cache-Control': 'no-store' };
const HEADERS = { 'User-Agent': 'GetSafe360-SharePreview/1.0 (+https://www.getsafe360.ai)', Accept: 'text/html,*/*' };
const MAX_HTML_BYTES = 2 * 1024 * 1024;

async function checkImage(url: string): Promise<ShareImageCheck> {
  try {
    const options = { timeoutMs: 8000, validate: isPublicUrlResolved, headers: HEADERS };
    let response = await fetchFollowingSafely(url, { ...options, method: 'HEAD' });
    // Some servers refuse HEAD; a GET shows the same headers, and the body is never read.
    if (!response.ok) {
      response = await fetchFollowingSafely(url, { ...options, method: 'GET' });
      await response.body?.cancel().catch(() => undefined);
    }
    const length = Number(response.headers.get('content-length'));
    return {
      ok: response.ok,
      status: response.status,
      contentType: response.headers.get('content-type'),
      bytes: Number.isFinite(length) && length > 0 ? length : null,
    };
  } catch {
    return { ok: false, status: null, contentType: null, bytes: null };
  }
}

export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;

  const limit = await rateLimit(`share-preview:${siteId}`, 30, 60 * 60 * 1000);
  if (!limit.ok) return NextResponse.json({ success: false, error: 'RATE_LIMITED' }, { status: 429 });

  // Only pages of the site itself: the path is resolved against the site address and must stay on its host.
  const site = new URL(access.site.siteUrl);
  const path = new URL(request.url).searchParams.get('path') || '/';
  let target: URL;
  try {
    target = new URL(path, site);
  } catch {
    return NextResponse.json({ success: false, error: 'INVALID_PATH' }, { status: 400 });
  }
  if (target.host !== site.host) return NextResponse.json({ success: false, error: 'INVALID_PATH' }, { status: 400 });

  let html: string;
  let finalUrl = target.toString();
  try {
    const response = await fetchFollowingSafely(finalUrl, { timeoutMs: 10000, validate: isPublicUrlResolved, headers: HEADERS });
    if (!response.ok) return NextResponse.json({ success: false, error: 'SITE_UNREACHABLE' }, { status: 502 });
    finalUrl = response.url || finalUrl;
    html = (await response.text()).slice(0, MAX_HTML_BYTES);
  } catch {
    return NextResponse.json({ success: false, error: 'SITE_UNREACHABLE' }, { status: 502 });
  }

  const preview = parseSharePreview(html, finalUrl);
  const checked = withImageCheck(preview, preview.image ? await checkImage(preview.image) : null);
  return NextResponse.json({ success: true, preview: checked }, { headers: NO_STORE });
}
