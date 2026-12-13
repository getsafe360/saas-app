// lib/wordpress/approval-sync.ts
//
// Settles runs that were queued for approval in WordPress (see approval-reconcile.ts):
// asks the connector what is still queued, live-checks what left the queue, and
// records the outcome on the run so Applied changes shows approved items.

import { and, eq } from 'drizzle-orm';
import type { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { fetchFollowingSafely } from '@/lib/net/safeFetch';
import { cspApprovalKind, cspHeaderFor, stateAfterApproval, type CspApprovalKind } from '@/lib/security/csp/approval';
import { readTestState, saveTestState } from '@/lib/security/csp/reports';
import { createWordPressClient } from './client';
import { verifyWordPressAction } from './verify';
import { isAwaitingApproval, reconcileApprovals, type QueuedRun } from './approval-reconcile';
import type { WordPressPlannedAction } from './types';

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
}): Promise<ApprovalSyncResult> {
  const { db, siteId } = params;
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

  const pull = await createWordPressClient({ siteUrl: params.siteUrl, tokenHash: params.tokenHash }).pull();
  const pendingIds = new Set((pull.pendingApproval ?? []).map((item) => item.id));

  const decisions = await reconcileApprovals({
    runs,
    pendingIds,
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
        .where(eq(wordpressActionRuns.id, run.id));
    } else {
      if (decision.outcome === 'dismissed') result.dismissed++;
      await db
        .update(wordpressActionRuns)
        .set({ ...base, status: decision.outcome })
        .where(eq(wordpressActionRuns.id, run.id));
    }
  }
  return result;
}
