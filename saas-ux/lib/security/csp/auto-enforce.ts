// lib/security/csp/auto-enforce.ts
//
// When does a report-only test give the green light? After a full week with no browser report of
// anything the policy would have blocked, and with the site still loading nothing the policy
// does not already allow (a quiet week alone could just mean no visitors). Pure, so it can be tested.

import { parseCsp, type CspPolicy } from './policy';
import type { CspTestState, CspViolationSummary } from './reports';

/** A week of normal traffic usually shows everything a site loads. */
export const GREEN_LIGHT_DAYS = 7;

export type GreenLight =
  | { verdict: 'not-testing' }
  | { verdict: 'wait'; daysLeft: number }
  /** Browsers reported blocked sources: the owner reviews them before anything is switched on. */
  | { verdict: 'review'; reports: number }
  | { verdict: 'switch-on' };

export function daysSince(startedAt: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(startedAt).getTime()) / 86_400_000));
}

export function greenLight(params: {
  state: CspTestState | null;
  violations: ReadonlyArray<CspViolationSummary>;
  now: Date;
  days?: number;
}): GreenLight {
  const { state, violations, now } = params;
  if (!state || state.mode !== 'report-only') return { verdict: 'not-testing' };
  const needed = params.days ?? GREEN_LIGHT_DAYS;
  const elapsed = daysSince(state.startedAt, now);
  if (elapsed < needed) return { verdict: 'wait', daysLeft: needed - elapsed };
  if (violations.length > 0) return { verdict: 'review', reports: violations.reduce((sum, v) => sum + v.count, 0) };
  return { verdict: 'switch-on' };
}

const SKIPPED = new Set(['report-uri', 'upgrade-insecure-requests', 'block-all-mixed-content']);

/**
 * True when every source a fresh look at the site would need is already in the tested policy
 * (so the site did not start loading something new during the test).
 */
export function policyCovers(tested: string, fresh: string): boolean {
  const have: CspPolicy = parseCsp(tested);
  const need: CspPolicy = parseCsp(fresh);
  for (const [directive, sources] of Object.entries(need)) {
    if (SKIPPED.has(directive) || !sources) continue;
    const allowed = new Set((have as Record<string, string[] | undefined>)[directive] ?? (have['default-src'] ?? []));
    for (const source of sources) {
      if (source === "'none'") continue;
      if (!allowed.has(source)) return false;
    }
  }
  return true;
}
