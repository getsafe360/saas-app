// lib/seo/link-check-run.ts
//
// Follows one internal link the way a crawler would, hop by hop, and reports where it ends.
// Same host only, every hop validated (SSRF), bounded by time and by a request budget.

import 'server-only';

import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { fetchWithTimeout } from '@/lib/net/fetchWithTimeout';
import type { LinkResult } from './link-check';

const MAX_HOPS = 5;
const HEADERS = { 'User-Agent': 'GetSafe360Bot/1.0 (+https://www.getsafe360.ai)', Accept: 'text/html,*/*;q=0.5' };

async function once(url: string, method: 'HEAD' | 'GET'): Promise<Response> {
  const res = await fetchWithTimeout(url, { method, redirect: 'manual', headers: HEADERS, timeoutMs: 8000 });
  if (method === 'GET') await res.body?.cancel().catch(() => undefined);
  return res;
}

export async function checkLink(url: string, siteHost: string): Promise<LinkResult> {
  let current = url;
  let hops = 0;
  try {
    for (;;) {
      const parsed = new URL(current);
      if (parsed.host !== siteHost || !(await isPublicUrlResolved(current))) return { status: 0, hops, finalUrl: current };
      let res = await once(current, 'HEAD');
      // Some servers refuse HEAD; a real request tells the truth.
      if (res.status === 405 || res.status === 501 || res.status === 403) res = await once(current, 'GET');
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hops >= MAX_HOPS) return { status: 0, hops, finalUrl: current };
        current = new URL(location, current).toString();
        hops++;
        continue;
      }
      return { status: res.status, hops, finalUrl: current };
    }
  } catch {
    return { status: 0, hops, finalUrl: current };
  }
}

/** Checks each address with a small pool, stopping when the deadline passes; the rest stay unchecked. */
export async function checkLinks(urls: ReadonlyArray<string>, siteHost: string, deadlineMs: number, concurrency = 8): Promise<Map<string, LinkResult>> {
  const results = new Map<string, LinkResult>();
  const stopAt = Date.now() + deadlineMs;
  let next = 0;
  const worker = async () => {
    while (next < urls.length && Date.now() < stopAt) {
      const url = urls[next++];
      results.set(url, await checkLink(url, siteHost));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return results;
}
