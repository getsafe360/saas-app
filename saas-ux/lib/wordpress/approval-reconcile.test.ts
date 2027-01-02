import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileApprovals, isAwaitingApproval, approvedInWordPress, type QueuedRun } from './approval-reconcile';

const queued = (id: string, actionId: string, startedAt: string, extra: Partial<QueuedRun> = {}): QueuedRun => ({
  id,
  actionId,
  status: 'skipped',
  startedAt,
  resultPayload: { connectorResult: { pendingApproval: true } },
  ...extra,
});

test('only skipped runs flagged pendingApproval are awaiting', () => {
  assert.equal(isAwaitingApproval(queued('a', 'x', '2026-01-01')), true);
  assert.equal(isAwaitingApproval(queued('a', 'x', '2026-01-01', { status: 'applied' })), false);
  assert.equal(isAwaitingApproval(queued('a', 'x', '2026-01-01', { resultPayload: null })), false);
});

test('a run still in the plugin queue keeps waiting, without a live check', async () => {
  let checks = 0;
  const out = await reconcileApprovals({
    runs: [queued('a', 'security-headers', '2026-01-01')],
    pendingIds: new Set(['security-headers']),
    verify: async () => (checks++, true),
  });
  assert.deepEqual(out.map((d) => d.outcome), ['pending']);
  assert.equal(checks, 0);
});

test('a run that left the queue is approved when the live check passes, dismissed when not', async () => {
  const out = await reconcileApprovals({
    runs: [queued('a', 'security-headers', '2026-01-01'), queued('b', 'wordpress-disable-file-edit', '2026-01-02')],
    pendingIds: new Set(),
    verify: async (run) => run.actionId === 'security-headers',
  });
  assert.deepEqual(out.map((d) => [d.runId, d.outcome]), [['a', 'approved'], ['b', 'dismissed']]);
});

test('re-queuing replaces the id: older runs are superseded, only the newest is decided', async () => {
  const out = await reconcileApprovals({
    runs: [queued('old', 'security-headers', '2026-01-01'), queued('new', 'security-headers', '2026-01-03')],
    pendingIds: new Set(['security-headers']),
    verify: async () => true,
  });
  assert.deepEqual(out.map((d) => [d.runId, d.outcome]), [['old', 'superseded'], ['new', 'pending']]);
});

test('a throwing live check leaves the run pending instead of dismissing it', async () => {
  const out = await reconcileApprovals({
    runs: [queued('a', 'security-headers', '2026-01-01')],
    pendingIds: new Set(),
    verify: async () => {
      throw new Error('site unreachable');
    },
  });
  assert.deepEqual(out.map((d) => d.outcome), ['pending']);
});

test('the WordPress run ID identifies the queued run when saves arrive out of order', async () => {
  const out = await reconcileApprovals({
    runs: [queued('other', 'security-headers', '2026-01-03'), queued('waiting', 'security-headers', '2026-01-01')],
    pendingIds: new Set(['security-headers']),
    pendingRunByAction: new Map([['security-headers', 'waiting']]),
    verify: async () => { throw new Error('the queued action should not be verified'); },
  });
  assert.deepEqual(out.map((d) => [d.runId, d.outcome]), [['other', 'superseded'], ['waiting', 'pending']]);
});

test('approvedInWordPress reads the marker reconciliation stores', () => {
  assert.equal(approvedInWordPress({ resultPayload: { approvedInWordPress: true } }), true);
  assert.equal(approvedInWordPress({ resultPayload: {} }), false);
});
