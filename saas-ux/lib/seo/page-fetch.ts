// lib/seo/page-fetch.ts
// One page of the site itself, fetched like a crawler: same host only, SSRF-safe, size-capped.

import 'server-only';

import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { fetchFollowingSafely } from '@/lib/net/safeFetch';

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const HEADERS = { 'User-Agent': 'GetSafe360Bot/1.0 (+https://www.getsafe360.ai)', Accept: 'text/html,*/*;q=0.5' };

export type PageFetch = { ok: true; html: string; url: string } | { ok: false; error: 'INVALID_PATH' | 'SITE_UNREACHABLE' };

export async function fetchSitePage(siteUrl: string, path: string): Promise<PageFetch> {
  const site = new URL(siteUrl);
  let target: URL;
  try {
    target = new URL(path, site);
  } catch {
    return { ok: false, error: 'INVALID_PATH' };
  }
  if (target.host !== site.host) return { ok: false, error: 'INVALID_PATH' };
  try {
    const response = await fetchFollowingSafely(target.toString(), { timeoutMs: 10_000, validate: isPublicUrlResolved, headers: HEADERS });
    if (!response.ok) return { ok: false, error: 'SITE_UNREACHABLE' };
    return { ok: true, html: (await response.text()).slice(0, MAX_HTML_BYTES), url: response.url || target.toString() };
  } catch {
    return { ok: false, error: 'SITE_UNREACHABLE' };
  }
}
