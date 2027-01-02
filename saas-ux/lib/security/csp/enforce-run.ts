// lib/security/csp/enforce-run.ts
//
// Switches the tested policy on. Shared by the owner's "Switch on" button and by the automatic
// switch-on once a test has run clean. The policy is recomputed here from the test and the
// candidate keys that are allowed, so nothing from a browser is ever applied as it is. The
// connector replaces the report-only header with the enforcing one in one step; undo restores
// the test. Reports keep arriving, now for what the policy actually blocks.

import 'server-only';

import { randomUUID } from 'node:crypto';
import { getDrizzle } from '@/lib/db/postgres';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { fetchFollowingSafely } from '@/lib/net/safeFetch';
import { applyVerdicts, buildCandidates, CSP_ENFORCE_ACTION_ID, CSP_ENFORCE_HEADER } from './proposal';
import { readTestState, readViolations, saveTestState } from './reports';
import { CSP_TEST_HEADER, preparePolicy } from './start';
import { createWordPressClient } from '@/lib/wordpress/client';

export type EnforceError =
  | 'NO_TEST'
  | 'REVIEW_STALE'
  | 'INVALID_POLICY'
  | 'CONNECTOR_UPDATE'
  | 'CONNECTOR_UNREACHABLE'
  | 'AWAITING_APPROVAL'
  | 'CONNECTOR_FAILED';

export type EnforceOutcome =
  | { ok: true; policy: string; runId: string | null; visible: boolean }
  | { ok: false; error: EnforceError; status: number; runId?: string | null; message?: string | null };

async function enforcedHeader(siteUrl: string): Promise<string | null> {
  try {
    const url = new URL(siteUrl);
    url.searchParams.set('gs360_verify', String(Date.now()));
    const response = await fetchFollowingSafely(url.toString(), {
      timeoutMs: 10_000,
      validate: isPublicUrlResolved,
      headers: { Accept: 'text/html', 'User-Agent': 'GetSafe360-WordPressVerifier/1.0' },
    });
    return response.headers.get('content-security-policy');
  } catch {
    return null;
  }
}

export async function enforceTestedPolicy(params: {
  siteId: string;
  siteUrl: string;
  tokenHash: string;
  /** Candidate keys the owner allowed; none for the automatic switch-on of a clean test. */
  allow: string[];
  /** True when GetSafe 360 switches it on after a clean test, not the owner's click. */
  automatic?: boolean;
}): Promise<EnforceOutcome> {
  const { siteId, siteUrl, tokenHash, allow } = params;

  const state = await readTestState(siteId);
  if (!state || state.mode !== 'report-only') return { ok: false, error: 'NO_TEST', status: 409 };

  // Every candidate, not only the top ones shown for review: an allowed source
  // must not drop out because other reports outranked it in the meantime.
  const candidates = buildCandidates(state.policy, await readViolations(siteId), Number.POSITIVE_INFINITY);
  const known = new Set(candidates.map((candidate) => candidate.key));
  if (allow.some((key) => !known.has(key))) {
    // The reports changed since the review (e.g. old ones expired): review again rather than switch on something else.
    return { ok: false, error: 'REVIEW_STALE', status: 409 };
  }
  const policy = preparePolicy(siteId, applyVerdicts(state.policy, candidates, allow));
  if (!policy) return { ok: false, error: 'INVALID_POLICY', status: 400 };

  const client = createWordPressClient({ siteUrl, tokenHash, timeout: 10_000 });
  try {
    const capabilities = await client.getCapabilities();
    if (!capabilities.capabilities?.securityCsp) return { ok: false, error: 'CONNECTOR_UPDATE', status: 422 };
  } catch {
    return { ok: false, error: 'CONNECTOR_UNREACHABLE', status: 502 };
  }

  const runId = randomUUID();
  let connectorResult: Awaited<ReturnType<typeof client.applyActions>>['results'][number] | null = null;
  try {
    const response = await client.applyActions([
      {
        id: CSP_ENFORCE_ACTION_ID,
        runId,
        type: 'set_security_headers',
        // One step: switch the policy on and end the report-only test.
        payload: { headers: { [CSP_ENFORCE_HEADER]: policy, [CSP_TEST_HEADER]: null } },
      },
    ]);
    connectorResult = response.results.find((item) => item.id === CSP_ENFORCE_ACTION_ID) ?? null;
  } catch {
    connectorResult = null;
  }
  const awaitingApproval = connectorResult?.pendingApproval === true;
  const applied = connectorResult?.status === 'applied';
  const live = applied ? await enforcedHeader(siteUrl) : null;
  const visible = Boolean(live);

  const db = getDrizzle();
  const [run] = await db
    .insert(wordpressActionRuns)
    .values({
      id: runId,
      siteId,
      actionId: CSP_ENFORCE_ACTION_ID,
      actionType: 'set_security_headers',
      title: params.automatic
        ? 'Switch on the Content-Security-Policy (automatic, after a clean test)'
        : 'Switch on the Content-Security-Policy',
      status: awaitingApproval ? 'skipped' : applied ? (visible ? 'applied' : 'failed') : 'failed',
      risk: 'medium',
      autoApplied: params.automatic === true,
      requiresApproval: true,
      inputPayload: { planAction: { payload: { sourceFindingIds: ['sec-csp'] } }, findingId: 'sec-csp', policy, allowed: allow },
      resultPayload: { message: connectorResult?.message ?? 'The connector did not apply the policy.', connectorResult },
      rollbackPayload: connectorResult?.rollback ?? null,
      verificationOk: applied ? visible : null,
      startedAt: new Date(),
      completedAt: new Date(),
    })
    .returning({ id: wordpressActionRuns.id });

  if (awaitingApproval) {
    // Plugin 1.14 queued the policy for a WordPress administrator: nothing is live yet, so no test state.
    return { ok: false, error: 'AWAITING_APPROVAL', status: 202, runId: run?.id ?? null };
  }
  if (!applied) {
    return { ok: false, error: 'CONNECTOR_FAILED', status: 502, message: connectorResult?.message ?? null };
  }

  await saveTestState(siteId, { mode: 'enforced', policy, startedAt: new Date().toISOString(), runId: run?.id ?? null });
  return { ok: true, policy, runId: run?.id ?? null, visible };
}
