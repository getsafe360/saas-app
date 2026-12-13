import test from 'node:test';
import assert from 'node:assert/strict';
import { cspApprovalKind, cspHeaderFor, stateAfterApproval } from './approval';

const now = new Date('2026-12-13T10:00:00Z');
const input = { policy: "default-src 'self'" };

test('only the two CSP actions are recognised', () => {
  assert.equal(cspApprovalKind('security-csp-report-only'), 'test');
  assert.equal(cspApprovalKind('security-csp-enforce'), 'enforce');
  assert.equal(cspApprovalKind('security-headers'), null);
});

test('each kind is checked against its own header', () => {
  assert.equal(cspHeaderFor('test'), 'Content-Security-Policy-Report-Only');
  assert.equal(cspHeaderFor('enforce'), 'Content-Security-Policy');
});

test('an approved test opens the report-only state with its policy', () => {
  const state = stateAfterApproval({ kind: 'test', runId: 'r1', inputPayload: input, current: null, now });
  assert.deepEqual(state, { mode: 'report-only', policy: "default-src 'self'", startedAt: now.toISOString(), runId: 'r1' });
});

test('an approved switch-on moves the state to enforced', () => {
  const current = { mode: 'report-only' as const, policy: 'x', startedAt: 'a', runId: 'r1' };
  const state = stateAfterApproval({ kind: 'enforce', runId: 'r2', inputPayload: input, current, now });
  assert.equal(state?.mode, 'enforced');
  assert.equal(state?.runId, 'r2');
});

test('a late-approved test does not replace an enforced policy', () => {
  const current = { mode: 'enforced' as const, policy: 'x', startedAt: 'a', runId: 'r2' };
  assert.equal(stateAfterApproval({ kind: 'test', runId: 'r1', inputPayload: input, current, now }), null);
});

test('nothing changes when the run is already the saved one or has no policy', () => {
  const current = { mode: 'report-only' as const, policy: 'x', startedAt: 'a', runId: 'r1' };
  assert.equal(stateAfterApproval({ kind: 'test', runId: 'r1', inputPayload: input, current, now }), null);
  assert.equal(stateAfterApproval({ kind: 'test', runId: 'r3', inputPayload: {}, current: null, now }), null);
});
