// app/api/jobs/csp-auto-enforce/route.ts
// The daily check of running Content-Security-Policy tests. A test that has run a full week with
// no reports, on a site that still loads nothing the policy does not allow, is switched on, with
// undo. A test with reports is left for the owner to review. Authorised by CRON_SECRET or an admin
// session, like the other jobs.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { getRedis } from '@/lib/api/redis';
import { getDrizzle } from '@/lib/db/postgres';
import { sites } from '@/lib/db/schema/sites/sites';
import { logger } from '@/lib/logger';
import { isAdminRequest } from '@/lib/server/isAdminRequest';
import { greenLight, policyCovers } from '@/lib/security/csp/auto-enforce';
import { enforceTestedPolicy } from '@/lib/security/csp/enforce-run';
import { activeTestSiteIds, readTestState, readViolations } from '@/lib/security/csp/reports';
import { scanSitePages } from '@/lib/security/csp/scan';
import { policyFromScan } from '@/lib/security/csp/start';

const log = logger('jobs/csp-auto-enforce');
const BUDGET_MS = 240_000;
/** After a try that could not finish (waiting for the administrator, site unreachable), wait before another. */
const RETRY_AFTER_SECONDS = 24 * 3600;
const triedMemory = new Map<string, number>();

async function authorize(req: NextRequest): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get('authorization') === `Bearer ${secret}`) return true;
  return isAdminRequest();
}

async function recentlyTried(siteId: string): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return (triedMemory.get(siteId) ?? 0) > Date.now();
  return Boolean(await redis.get(`csp:auto-tried:${siteId}`));
}

async function markTried(siteId: string): Promise<void> {
  const redis = getRedis();
  if (!redis) {
    triedMemory.set(siteId, Date.now() + RETRY_AFTER_SECONDS * 1000);
    return;
  }
  await redis.set(`csp:auto-tried:${siteId}`, '1', { ex: RETRY_AFTER_SECONDS });
}

async function connectedSite(siteId: string): Promise<{ siteUrl: string; tokenHash: string } | null> {
  const [row] = await getDrizzle()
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
  if (!row) return null;
  const tokenHash = row.tokenHash || ((row.wordpressConnection as { tokenHash?: string } | null)?.tokenHash ?? null);
  if (!tokenHash || !row.isConnected || row.connectionStatus !== 'connected') return null;
  return { siteUrl: row.siteUrl, tokenHash };
}

export async function GET(req: NextRequest) {
  if (!(await authorize(req))) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });

  const started = Date.now();
  const result = { looked: 0, switchedOn: 0, waiting: 0, review: 0, skipped: 0 };
  for (const siteId of await activeTestSiteIds()) {
    if (Date.now() - started > BUDGET_MS) break;
    result.looked++;
    try {
      const state = await readTestState(siteId);
      const light = greenLight({ state, violations: await readViolations(siteId), now: new Date() });
      if (light.verdict === 'not-testing') {
        result.skipped++;
        continue;
      }
      if (light.verdict === 'wait') {
        result.waiting++;
        continue;
      }
      if (light.verdict === 'review') {
        result.review++;
        continue;
      }
      if (!state || (await recentlyTried(siteId))) {
        result.skipped++;
        continue;
      }
      const site = await connectedSite(siteId);
      if (!site) {
        result.skipped++;
        continue;
      }
      // A quiet week alone could mean no visitors: the site must also still load nothing the policy blocks.
      const scan = await scanSitePages(site.siteUrl);
      const fresh = scan.pages.length > 0 ? policyFromScan(siteId, site.siteUrl, scan.pages.map((page) => page.resources)) : null;
      if (!fresh || !policyCovers(state.policy, fresh)) {
        await markTried(siteId);
        result.review++;
        continue;
      }
      const outcome = await enforceTestedPolicy({ siteId, ...site, allow: [], automatic: true });
      if (outcome.ok) {
        result.switchedOn++;
        log.info('policy switched on after a clean test', { siteId });
      } else {
        await markTried(siteId);
        result.skipped++;
        log.warn('automatic switch-on did not finish', { siteId, error: outcome.error });
      }
    } catch (error) {
      result.skipped++;
      log.error('automatic switch-on failed', { siteId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return NextResponse.json(result);
}
