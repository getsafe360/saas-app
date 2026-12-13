// POST /api/sites/[id]/seo-geo/meta-drafts   { chunk?: number }
//
// Drafts titles and meta descriptions for the pages of the latest crawl that
// need them, one chunk of one page type at a time. Nothing is written to the
// site: the person reviews the drafts and applies them with meta-apply.

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/api/rate-limit';
import { loadCrawl } from '@/lib/seo/store';
import { acceptDrafts, chunkByKind, metaCandidates } from '@/lib/seo/meta-draft';
import { draftMeta, metaDraftsAvailable } from '@/lib/seo/meta-draft-ai';
import { loadOwnedSite } from '@/lib/wordpress/site-access';

export const runtime = 'nodejs';
export const maxDuration = 90;

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;

  if (!metaDraftsAvailable()) {
    return NextResponse.json({ success: false, error: 'AI_UNAVAILABLE' }, { status: 503, headers: NO_STORE });
  }
  const limit = await rateLimit(`meta-drafts:${siteId}`, 20, 60 * 60 * 1000);
  if (!limit.ok) return NextResponse.json({ success: false, error: 'RATE_LIMITED' }, { status: 429, headers: NO_STORE });

  const body = await request.json().catch(() => ({}));
  const requested = Number.isInteger(body?.chunk) && body.chunk >= 0 ? (body.chunk as number) : 0;

  const crawl = await loadCrawl(siteId).catch(() => null);
  if (!crawl) return NextResponse.json({ success: false, error: 'NO_CRAWL' }, { status: 409, headers: NO_STORE });

  const candidates = metaCandidates(crawl.pages);
  const chunks = chunkByKind(candidates);
  const chunk = chunks[requested];
  if (!chunk) {
    return NextResponse.json({ success: true, total: candidates.length, chunks: chunks.length, chunk: requested, items: [] }, { headers: NO_STORE });
  }

  try {
    const output = await draftMeta({ host: new URL(access.site.siteUrl).host, candidates: chunk });
    const { accepted, rejected } = acceptDrafts(output, chunk);
    const draftByPath = new Map(accepted.map((d) => [d.path, d]));
    const problemByPath = new Map(rejected.map((r) => [r.path, r.problem]));
    return NextResponse.json(
      {
        success: true,
        total: candidates.length,
        chunks: chunks.length,
        chunk: requested,
        kind: chunk[0].kind,
        items: chunk.map((c) => ({
          path: c.path,
          kind: c.kind,
          reasons: c.reasons,
          current: { title: c.title, description: c.description },
          draft: draftByPath.has(c.path)
            ? { title: draftByPath.get(c.path)!.title, description: draftByPath.get(c.path)!.description }
            : null,
          problem: problemByPath.get(c.path) ?? null,
        })),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.warn('[seo-geo/meta-drafts] failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ success: false, error: 'DRAFT_FAILED' }, { status: 502, headers: NO_STORE });
  }
}
