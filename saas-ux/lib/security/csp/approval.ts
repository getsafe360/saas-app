// lib/security/csp/approval.ts
//
// Plugin 1.14 queues CSP changes for a WordPress administrator. The start and
// switch-on routes record them as "skipped, awaiting approval" and save no test
// state. Once the administrator approves in WordPress, the dashboard has to
// finish what the route could not: check the header is live, and open the test
// (or enforced) state so review and switch-on continue.

import { CSP_ENFORCE_ACTION_ID, CSP_ENFORCE_HEADER } from './proposal';
import type { CspTestState } from './reports';
import { CSP_TEST_ACTION_ID, CSP_TEST_HEADER } from './start';

export type CspApprovalKind = 'test' | 'enforce';

export function cspApprovalKind(actionId: string): CspApprovalKind | null {
  if (actionId === CSP_TEST_ACTION_ID) return 'test';
  if (actionId === CSP_ENFORCE_ACTION_ID) return 'enforce';
  return null;
}

/** The response header that shows an approved run of this kind is live. */
export function cspHeaderFor(kind: CspApprovalKind): string {
  return kind === 'test' ? CSP_TEST_HEADER : CSP_ENFORCE_HEADER;
}

/**
 * The state to save for an approved run, or null when nothing should change.
 * An approved test never replaces an enforced policy that went live meanwhile.
 */
export function stateAfterApproval(params: {
  kind: CspApprovalKind;
  runId: string;
  inputPayload: unknown;
  current: CspTestState | null;
  now: Date;
}): CspTestState | null {
  const policy = (params.inputPayload as { policy?: unknown } | null | undefined)?.policy;
  if (typeof policy !== 'string' || policy.length === 0) return null;
  if (params.kind === 'test' && params.current?.mode === 'enforced') return null;
  if (params.current?.runId === params.runId) return null;
  return {
    mode: params.kind === 'test' ? 'report-only' : 'enforced',
    policy,
    startedAt: params.now.toISOString(),
    runId: params.runId,
  };
}
