// GET /api/sites/[id]/wordpress/changes
//
// Connector changes made to this site, newest first, with whether each can be
// undone right now (see lib/wordpress/applied-changes.ts).

import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { getDrizzle } from '@/lib/db/postgres';
import { sites } from '@/lib/db/schema/sites/sites';
import { users } from '@/lib/db/schema/auth/users';
import { toAppliedChanges } from '@/lib/wordpress/applied-changes';
import { syncApprovals } from '@/lib/wordpress/approval-sync';
import { loadChangeRuns } from '@/lib/wordpress/change-runs';

export const dynamic = 'force-dynamic';

/**
 * Only runs that changed the site carry an inverse, so filtering on it in SQL
 * keeps skipped and no-op runs from crowding real changes out of the limit.
 * The limit still leaves enough history to decide undo order.
 */
const HISTORY_LIMIT = 200;

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  }

  const db = getDrizzle();
  const [dbUser] = await db.select({ id: users.id }).from(users).where(eq(users.clerkUserId, userId)).limit(1);
  const [site] = await db
    .select({ id: sites.id, userId: sites.userId, siteUrl: sites.siteUrl, tokenHash: sites.tokenHash })
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);

  if (!site) {
    return NextResponse.json({ success: false, error: 'SITE_NOT_FOUND' }, { status: 404 });
  }
  // Fail closed: without a matching user row we cannot prove ownership.
  if (!dbUser || site.userId !== dbUser.id) {
    return NextResponse.json({ success: false, error: 'FORBIDDEN' }, { status: 403 });
  }

  // Items an administrator approved in WordPress count as applied from here on.
  // Best effort: an unreachable site must not hide the history we already have.
  if (site.siteUrl && site.tokenHash) {
    await syncApprovals({ db, siteId, siteUrl: site.siteUrl, tokenHash: site.tokenHash }).catch((error) => {
      console.warn('[wordpress/changes] approval sync skipped:', error?.message ?? error);
    });
  }

  const runs = await loadChangeRuns(db, siteId, HISTORY_LIMIT);

  return NextResponse.json(
    { success: true, changes: toAppliedChanges(runs) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
