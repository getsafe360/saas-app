import assert from 'node:assert/strict';
import test from 'node:test';

import { greenLight, policyCovers } from './auto-enforce';
import type { CspTestState, CspViolationSummary } from './reports';

const now = new Date('2026-12-20T12:00:00Z');
const state = (startedAt: string, mode: CspTestState['mode'] = 'report-only'): CspTestState => ({
  mode,
  policy: "default-src 'self'",
  startedAt,
  runId: null,
});
const report: CspViolationSummary = { directive: 'script-src', blocked: 'https://x.example', count: 3, page: '/' };

test('nothing is switched on while the test is young', () => {
  assert.deepEqual(greenLight({ state: state('2026-12-17T12:00:00Z'), violations: [], now }), { verdict: 'wait', daysLeft: 4 });
});

test('a clean week gives the green light', () => {
  assert.deepEqual(greenLight({ state: state('2026-12-13T12:00:00Z'), violations: [], now }), { verdict: 'switch-on' });
});

test('reports after a week mean the owner reviews, never an automatic switch-on', () => {
  assert.deepEqual(greenLight({ state: state('2026-12-01T12:00:00Z'), violations: [report], now }), { verdict: 'review', reports: 3 });
});

test('no test, or a policy already switched on, is not a candidate', () => {
  assert.deepEqual(greenLight({ state: null, violations: [], now }), { verdict: 'not-testing' });
  assert.deepEqual(greenLight({ state: state('2026-12-01T12:00:00Z', 'enforced'), violations: [], now }), { verdict: 'not-testing' });
});

test('a site that started loading something new is not covered by the tested policy', () => {
  const tested = "default-src 'self'; script-src 'self' https://a.example; report-uri https://r.example/x";
  assert.equal(policyCovers(tested, "default-src 'self'; script-src 'self' https://a.example"), true);
  assert.equal(policyCovers(tested, "default-src 'self'; script-src 'self' https://a.example https://new.example"), false);
  // A directive the tested policy leaves to default-src falls back to it.
  assert.equal(policyCovers(tested, "default-src 'self'; img-src 'self'"), true);
  assert.equal(policyCovers(tested, "default-src 'self'; img-src 'self' data:"), false);
});
