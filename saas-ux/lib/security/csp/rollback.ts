import { and, desc, eq, inArray } from 'drizzle-orm';
import type { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { approvedInWordPress } from '@/lib/wordpress/approval-reconcile';
import { CSP_ENFORCE_ACTION_ID } from './proposal';
import { clearTestState, saveTestState } from './reports';
import { CSP_TEST_ACTION_ID } from './start';

export const CSP_ACTIONS = [CSP_TEST_ACTION_ID, CSP_ENFORCE_ACTION_ID];

/** Restore the newest CSP step still in place after an undo. */
export async function reconcileCspRollback(
  db: ReturnType<typeof getDrizzle>, siteId: string, rolledBackIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  const runs = await db.select({
    id: wordpressActionRuns.id,
    actionId: wordpressActionRuns.actionId,
    rollbackPayload: wordpressActionRuns.rollbackPayload,
    inputPayload: wordpressActionRuns.inputPayload,
    resultPayload: wordpressActionRuns.resultPayload,
    startedAt: wordpressActionRuns.startedAt,
  }).from(wordpressActionRuns).where(and(
    eq(wordpressActionRuns.siteId, siteId),
    inArray(wordpressActionRuns.actionId, CSP_ACTIONS),
    inArray(wordpressActionRuns.status, ['applied', 'failed']),
  )).orderBy(desc(wordpressActionRuns.startedAt));

  const active = runs.find((run) => !rolledBackIds.has(run.id) && (run.rollbackPayload || approvedInWordPress(run)));
  const policy = (active?.inputPayload as { policy?: unknown } | null)?.policy;
  if (!active || typeof policy !== 'string') {
    await clearTestState(siteId);
    return;
  }
  await saveTestState(siteId, {
    mode: active.actionId === CSP_ENFORCE_ACTION_ID ? 'enforced' : 'report-only',
    policy,
    startedAt: (active.startedAt ?? new Date()).toISOString(),
    runId: active.id,
  });
}
