// lib/wordpress/approval-reconcile.ts
//
// Plugin 1.14 queues security changes until a WordPress administrator approves
// them, so the dashboard first records them as "skipped, awaiting approval".
// This decides what became of each queued run by comparing it with the
// connector's current /pull `pendingApproval` list:
//   - still queued                         → keep waiting
//   - gone, and the live check passes      → approved: the change is applied
//   - gone, and the live check fails       → dismissed (or never took effect)
//   - a newer run for the same action      → superseded (the plugin replaces the queued id)

export interface QueuedRun {
  id: string;
  actionId: string;
  status: string;
  startedAt: Date | string;
  resultPayload?: unknown;
  inputPayload?: unknown;
}

export type ReconcileOutcome = 'pending' | 'approved' | 'dismissed' | 'superseded';

export interface ReconcileDecision {
  runId: string;
  actionId: string;
  outcome: ReconcileOutcome;
}

export function isAwaitingApproval(run: QueuedRun): boolean {
  if (run.status !== 'skipped') return false;
  const result = run.resultPayload as { connectorResult?: { pendingApproval?: unknown } | null } | null | undefined;
  return result?.connectorResult?.pendingApproval === true;
}

/** True once reconciliation recorded that an administrator approved the run in WordPress. */
export function approvedInWordPress(run: Pick<QueuedRun, 'resultPayload'>): boolean {
  const result = run.resultPayload as { approvedInWordPress?: unknown } | null | undefined;
  return result?.approvedInWordPress === true;
}

/**
 * @param pendingIds ids from the connector's `pendingApproval` list
 * @param verify live check for one run, called only for runs that left the queue
 */
export async function reconcileApprovals(params: {
  runs: ReadonlyArray<QueuedRun>;
  pendingIds: ReadonlySet<string>;
  pendingRunByAction?: ReadonlyMap<string, string>;
  verify: (run: QueuedRun) => Promise<boolean>;
}): Promise<ReconcileDecision[]> {
  const time = (run: QueuedRun) => new Date(run.startedAt).getTime();
  const newestByAction = new Map<string, QueuedRun>();
  for (const run of params.runs) {
    const current = newestByAction.get(run.actionId);
    if (!current || time(run) > time(current)) newestByAction.set(run.actionId, run);
  }

  const decisions: ReconcileDecision[] = [];
  for (const run of params.runs.filter(isAwaitingApproval)) {
    const base = { runId: run.id, actionId: run.actionId };
    const pendingRunId = params.pendingRunByAction?.get(run.actionId);
    if (pendingRunId) {
      decisions.push({ ...base, outcome: pendingRunId === run.id ? 'pending' : 'superseded' });
    } else if (newestByAction.get(run.actionId)?.id !== run.id) {
      decisions.push({ ...base, outcome: 'superseded' });
    } else if (params.pendingIds.has(run.actionId)) {
      decisions.push({ ...base, outcome: 'pending' });
    } else {
      let ok = false;
      try {
        ok = await params.verify(run);
      } catch {
        // A failed check must not be read as "dismissed": retry on the next refresh.
        decisions.push({ ...base, outcome: 'pending' });
        continue;
      }
      decisions.push({ ...base, outcome: ok ? 'approved' : 'dismissed' });
    }
  }
  return decisions;
}
