// Quick WordPress check for a newly added site, so the dashboard can show the right hint
// (and only the right hint) before the first analysis has run.

import { fetchFollowingSafely, type UrlValidator } from '@/lib/net/safeFetch';

const MAX_BYTES = 300_000;

/** True when the page's HTML carries the usual WordPress fingerprints. */
export function looksLikeWordPress(html: string): boolean {
  return (
    /\/wp-(content|includes)\//i.test(html) ||
    /<meta[^>]+name=["']generator["'][^>]*content=["']WordPress/i.test(html) ||
    /<link[^>]+rel=["']https:\/\/api\.w\.org\/["']/i.test(html)
  );
}

/** "wordpress" when the home page looks like WordPress, otherwise null (unknown, not "no"). */
export async function detectWordPress(
  siteUrl: string,
  opts: { validate?: UrlValidator } = {},
): Promise<'wordpress' | null> {
  try {
    const res = await fetchFollowingSafely(siteUrl, {
      timeoutMs: 4000,
      validate: opts.validate,
      headers: { 'user-agent': 'GetSafe360-Bot/1.0 (+https://www.getsafe360.ai)', accept: 'text/html' },
    });
    if (!res.ok) return null;
    const text = (await res.text()).slice(0, MAX_BYTES);
    return looksLikeWordPress(text) ? 'wordpress' : null;
  } catch {
    return null;
  }
}
