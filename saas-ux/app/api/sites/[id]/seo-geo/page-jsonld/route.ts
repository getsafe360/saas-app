// GET  /api/sites/[id]/seo-geo/page-jsonld                          pages that could carry FAQ or business markup
// POST /api/sites/[id]/seo-geo/page-jsonld {action:'draft', ...}   read one page, return what it supports
// POST /api/sites/[id]/seo-geo/page-jsonld {action:'apply', ...}   write the reviewed block (and record it for Undo)
//
// Nothing is written without the person's review, and the server re-reads the page and
// re-checks every value on apply: a value the page does not contain never reaches the site.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { rateLimit } from '@/lib/api/rate-limit';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { createWordPressClient } from '@/lib/wordpress/client';
import { loadOwnedSite } from '@/lib/wordpress/site-access';
import { loadCrawl } from '@/lib/seo/store';
import { fetchSitePage } from '@/lib/seo/page-fetch';
import {
  businessJsonld,
  checkBusiness,
  checkFaq,
  extractPageText,
  faqJsonld,
  jsonldActionId,
  jsonldApplySchema,
  jsonldCandidates,
  type BusinessFields,
  type FaqItem,
} from '@/lib/seo/page-jsonld';
import { pageJsonldAvailable, readBusiness, readFaq } from '@/lib/seo/page-jsonld-ai';

export const runtime = 'nodejs';
export const maxDuration = 90;

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });

const draftSchema = z.object({ action: z.literal('draft'), kind: z.enum(['FAQPage', 'LocalBusiness']), path: z.string().min(1).max(500).regex(/^\//) });

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId);
  if ('error' in access) return access.error;
  const crawl = await loadCrawl(siteId).catch(() => null);
  if (!crawl) return fail('NO_CRAWL', 409);
  return NextResponse.json({ success: true, candidates: jsonldCandidates(crawl.pages).slice(0, 20) }, { headers: NO_STORE });
}

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const body = await request.json().catch(() => null);
  const applying = body?.action === 'apply';
  const access = await loadOwnedSite(siteId, { requireConnection: applying });
  if ('error' in access) return access.error;

  const limit = await rateLimit(`page-jsonld:${applying ? 'apply' : 'draft'}:${siteId}`, applying ? 30 : 20, 60 * 60 * 1000);
  if (!limit.ok) return fail('RATE_LIMITED', 429);
  const host = new URL(access.site.siteUrl).host;

  if (!applying) {
    if (!pageJsonldAvailable()) return fail('AI_UNAVAILABLE', 503);
    const parsed = draftSchema.safeParse(body);
    if (!parsed.success) return fail('INVALID_REQUEST', 400);
    const { kind, path } = parsed.data;
    const page = await fetchSitePage(access.site.siteUrl, path);
    if (!page.ok) return fail(page.error, page.error === 'INVALID_PATH' ? 400 : 502);
    const text = extractPageText(page.html);
    try {
      if (kind === 'FAQPage') {
        const output = await readFaq({ host, path, text });
        const { items, dropped } = checkFaq(output.items, text);
        return NextResponse.json({ success: true, kind, path, items, dropped, jsonld: items.length ? faqJsonld(items) : null }, { headers: NO_STORE });
      }
      const output = await readBusiness({ host, path, text });
      const fields = checkBusiness(output, text);
      return NextResponse.json({ success: true, kind, path, fields, jsonld: fields ? businessJsonld(fields, page.url) : null }, { headers: NO_STORE });
    } catch (error) {
      console.warn('[seo-geo/page-jsonld] draft failed:', error instanceof Error ? error.message : error);
      return fail('DRAFT_FAILED', 502);
    }
  }

  // ---- apply ----
  const tokenHash = access.tokenHash;
  if (!tokenHash) return fail('WORDPRESS_NOT_CONNECTED', 422);
  const parsed = jsonldApplySchema.safeParse(body);
  if (!parsed.success) return fail('INVALID_REQUEST', 400);
  const input = parsed.data;

  const page = await fetchSitePage(access.site.siteUrl, input.path);
  if (!page.ok) return fail(page.error, page.error === 'INVALID_PATH' ? 400 : 502);
  const text = extractPageText(page.html);

  let jsonld: Record<string, unknown> | null = null;
  if (input.kind === 'FAQPage') {
    const { items } = checkFaq(input.items as FaqItem[], text);
    if (items.length > 0) jsonld = faqJsonld(items);
  } else {
    const fields = checkBusiness({ found: true, ...input.fields }, text);
    if (fields) jsonld = businessJsonld(fields as BusinessFields, page.url);
  }
  // The edited text no longer matches the page: refuse rather than publish something the page does not say.
  if (!jsonld) return fail('NOT_ON_PAGE', 422);

  const actionId = jsonldActionId(input.kind, input.path);
  const client = createWordPressClient({ siteUrl: access.site.siteUrl, tokenHash, timeout: 20_000 });
  let result;
  try {
    const response = await client.applyActions([{ id: actionId, type: 'set_page_jsonld', payload: { path: input.path, key: input.kind, jsonld } }]);
    result = response.success ? response.results?.find((r) => r.id === actionId) : undefined;
  } catch (error) {
    console.warn('[seo-geo/page-jsonld] connector failed:', error instanceof Error ? error.message : error);
    return fail('CONNECTOR_FAILED', 502);
  }
  const applied = result?.status === 'applied';

  try {
    const now = new Date();
    await getDrizzle()
      .insert(wordpressActionRuns)
      .values({
        siteId,
        actionId,
        actionType: 'set_page_jsonld',
        title: `${input.kind === 'FAQPage' ? 'FAQ markup' : 'Business details'} for ${input.path}`,
        status: applied ? 'applied' : 'skipped',
        risk: 'low',
        autoApplied: false,
        requiresApproval: false,
        inputPayload: { path: input.path, kind: input.kind },
        resultPayload: { message: result?.message ?? '', connectorResult: { status: applied ? 'applied' : 'skipped' } },
        rollbackPayload: applied ? (result?.rollback ?? null) : null,
        verificationOk: applied ? true : null,
        startedAt: now,
        completedAt: now,
      });
  } catch (error) {
    console.warn('[seo-geo/page-jsonld] run history skipped:', error instanceof Error ? error.message : error);
  }

  return NextResponse.json({ success: true, applied, message: result?.message ?? 'The connector did not answer.', jsonld }, { headers: NO_STORE });
}
