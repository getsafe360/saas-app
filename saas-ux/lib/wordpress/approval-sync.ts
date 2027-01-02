// lib/wordpress/approval-sync.ts
//
// Settles runs that were queued for approval in WordPress (see approval-reconcile.ts):
// asks the connector what is still queued, live-checks what left the queue, and
// records the outcome on the run so Applied changes shows approved items.

import { and, eq, inArray } from 'drizzle-orm';
import type { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { fetchFollowingSafely } from '@/lib/net/safeFetch';
import { cspApprovalKind, cspHeaderFor, stateAfterApproval, type CspApprovalKind } from '@/lib/security/csp/approval';
import { readTestState, saveTestState } from '@/lib/security/csp/reports';
import { createWordPressClient, type WordPressPullResponse } from './client';
import { verifyWordPressAction } from './verify';
import { isAwaitingApproval, reconcileApprovals, type QueuedRun } from './approval-reconcile';
import type { WordPressPlannedAction } from './types';
import { reconcileCspRollback } from '@/lib/security/csp/rollback';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A missing header or a missing history entry is not proof of an undo. */
export async function syncWordPressUndos(
  db: ReturnType<typeof getDrizzle>, siteId: string, pull: WordPressPullResponse,
): Promise<void> {
  if (!Array.isArray(pull.undoneChanges)) return;
  const receipts = new Map<string, Date>();
  for (const receipt of pull.undoneChanges.slice(-100)) {
    if (typeof receipt?.runId !== 'string' || !UUID.test(receipt.runId) || typeof receipt.undoneAt !== 'string') continue;
    const date = new Date(receipt.undoneAt);
    if (Number.isFinite(date.getTime())) receipts.set(receipt.runId, date);
  }
  if (!receipts.size) return;

  const runs = await db.select({
    id: wordpressActionRuns.id,
    actionId: wordpressActionRuns.actionId,
    status: wordpressActionRuns.status,
    startedAt: wordpressActionRuns.startedAt,
    resultPayload: wordpressActionRuns.resultPayload,
  }).from(wordpressActionRuns).where(and(
    eq(wordpressActionRuns.siteId, siteId),
    inArray(wordpressActionRuns.id, [...receipts.keys()]),
    inArray(wordpressActionRuns.status, ['applied', 'failed', 'skipped', 'dismissed', 'superseded']),
  ));

  let cspUndone = false;
  for (const run of runs) {
    const previous = run.resultPayload as { connectorResult?: { pendingApproval?: boolean; status?: string } } | null;
    const queued = previous?.connectorResult?.pendingApproval === true;
    if (!queued && previous?.connectorResult?.status !== 'applied') continue;
    const [updated] = await db.update(wordpressActionRuns).set({
      status: 'rolled_back',
      completedAt: receipts.get(run.id)!,
      resultPayload: queued ? { ...previous, approvedInWordPress: true } : run.resultPayload,
    }).where(and(
      eq(wordpressActionRuns.siteId, siteId),
      eq(wordpressActionRuns.id, run.id),
      inArray(wordpressActionRuns.status, ['applied', 'failed', 'skipped', 'dismissed', 'superseded']),
    )).returning({ id: wordpressActionRuns.id });
    if (updated && cspApprovalKind(run.actionId)) cspUndone = true;
  }
  if (cspUndone) await reconcileCspRollback(db, siteId);
}

export interface ApprovalSyncResult {
  approved: number;
  dismissed: number;
  pending: number;
}

/** Live check for CSP runs: they carry no fixer, so look for the response header itself. */
async function cspHeaderLive(siteUrl: string, kind: CspApprovalKind): Promise<boolean> {
  const url = new URL(siteUrl);
  url.searchParams.set('gs360_verify', String(Date.now()));
  const response = await fetchFollowingSafely(url.toString(), {
    timeoutMs: 10_000,
    validate: isPublicUrlResolved,
    headers: { Accept: 'text/html', 'User-Agent': 'GetSafe360-WordPressVerifier/1.0' },
  });
  return Boolean(response.headers.get(cspHeaderFor(kind)));
}

export async function syncApprovals(params: {
  db: ReturnType<typeof getDrizzle>;
  siteId: string;
  siteUrl: string;
  tokenHash: string;
  pull?: WordPressPullResponse;
}): Promise<ApprovalSyncResult> {
  const { db, siteId } = params;
  const pull = params.pull ?? await createWordPressClient({ siteUrl: params.siteUrl, tokenHash: params.tokenHash }).pull();
  await syncWordPressUndos(db, siteId, pull);
  const rows = await db
    .select({
      id: wordpressActionRuns.id,
      actionId: wordpressActionRuns.actionId,
      status: wordpressActionRuns.status,
      startedAt: wordpressActionRuns.startedAt,
      resultPayload: wordpressActionRuns.resultPayload,
      inputPayload: wordpressActionRuns.inputPayload,
    })
    .from(wordpressActionRuns)
    .where(and(eq(wordpressActionRuns.siteId, siteId), eq(wordpressActionRuns.status, 'skipped')));
  const runs = rows as QueuedRun[];
  const result: ApprovalSyncResult = { approved: 0, dismissed: 0, pending: 0 };
  if (!runs.some(isAwaitingApproval)) return result;

  const pendingIds = new Set((pull.pendingApproval ?? []).map((item) => item.id));
  const pendingRunByAction = new Map((pull.pendingApproval ?? []).flatMap((item) =>
    item.runId ? [[item.id, item.runId] as const] : [],
  ));

  const decisions = await reconcileApprovals({
    runs,
    pendingIds,
    pendingRunByAction,
    verify: async (run) => {
      const cspKind = cspApprovalKind(run.actionId);
      if (cspKind) return cspHeaderLive(params.siteUrl, cspKind);
      const action = (run.inputPayload as { planAction?: WordPressPlannedAction | null } | null)?.planAction;
      if (!action) return false;
      return (await verifyWordPressAction({ siteUrl: params.siteUrl, tokenHash: params.tokenHash, action })).success;
    },
  });

  for (const decision of decisions) {
    if (decision.outcome === 'pending') {
      result.pending++;
      continue;
    }
    const run = runs.find((r) => r.id === decision.runId)!;
    const previous = (run.resultPayload ?? {}) as Record<string, unknown>;
    const base = { completedAt: new Date() };
    if (decision.outcome === 'approved') {
      result.approved++;
      const cspKind = cspApprovalKind(run.actionId);
      if (cspKind) {
        // Open the test or enforced state the route could not save while the change was queued.
        try {
          const next = stateAfterApproval({
            kind: cspKind,
            runId: run.id,
            inputPayload: run.inputPayload,
            current: await readTestState(siteId),
            now: new Date(),
          });
          if (next) await saveTestState(siteId, next);
        } catch (error) {
          console.warn('[wordpress/approval-sync] CSP state not saved:', (error as Error)?.message ?? error);
        }
      }
      await db
        .update(wordpressActionRuns)
        .set({
          ...base,
          status: 'applied',
          verificationOk: true,
          resultPayload: { ...previous, approvedInWordPress: true },
        })
        .where(and(eq(wordpressActionRuns.id, run.id), eq(wordpressActionRuns.status, 'skipped')));
    } else {
      if (decision.outcome === 'dismissed') result.dismissed++;
      await db
        .update(wordpressActionRuns)
        .set({ ...base, status: decision.outcome })
        .where(and(eq(wordpressActionRuns.id, run.id), eq(wordpressActionRuns.status, 'skipped')));
    }
  }
  return result;
}
