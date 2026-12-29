import assert from "node:assert/strict";
import test from "node:test";
import { nextCockpitAction, nextWordPressAction, type WebsiteIntelligence } from "./next-action";

const scan = {
  source: "public-scan" as const,
  jobId: "scan-1",
  at: "2026-12-20T12:00:00Z",
  issueCount: 4,
  fixableCount: 2,
};
const site: WebsiteIntelligence["site"] = {
  id: "site-1",
  name: "Example",
  url: "https://example.com/",
  cms: "wordpress",
  connection: "connected",
};
const context: WebsiteIntelligence = {
  site,
  scan,
  wordpress: null,
  csp: null,
  activeJob: null,
  pendingWordPressApprovals: [],
  recentChanges: [],
};
const view = {
  scanPhase: "idle" as const,
  hasChecklist: true,
  hasCspPanel: true,
  hasLiveTelemetry: true,
  findingIds: ["perf-object-cache"],
  cleanupFindingIds: [],
};

test("the advanced cockpit keeps its existing scan, reconnect and fix priorities", () => {
  const input = { scan, scanPhase: "idle" as const, connection: site.connection, cms: site.cms, canFix: true };
  assert.equal(nextCockpitAction(input), "fix");
  assert.equal(nextCockpitAction({ ...input, canFix: false }), "review");
  assert.equal(nextCockpitAction({ ...input, scan: null }), "firstScan");
  assert.equal(nextCockpitAction({ ...input, connection: "error" }), "reconnect");
  assert.equal(nextCockpitAction({ ...input, connection: "disconnected" }), "found");
  assert.equal(nextCockpitAction({ ...input, scanPhase: "running", connection: "error" }), "scanning");
  assert.equal(nextCockpitAction({ ...input, fixState: { running: false, done: 2, total: 2 } }), "fixed");
});

test("busy jobs and connector blockers govern which actions Sparky offers", () => {
  const pending = { ...context, pendingWordPressApprovals: ["security-csp-enforce"] };
  assert.equal(nextWordPressAction({ ...pending, activeJob: "scan" }, view).target, null);
  assert.equal(nextWordPressAction({ ...pending, activeJob: "fix" }, view).id, "fixing");
  assert.equal(nextWordPressAction({ ...pending, site: { ...site, connection: "error" } }, view).id, "reconnect");
  assert.equal(nextWordPressAction({ ...pending, site: { ...site, connection: "pending" } }, view).id, "connect");
  assert.equal(nextWordPressAction(pending, view).target, "wordpress-admin");
  assert.equal(nextWordPressAction(context, { ...view, hasLiveTelemetry: false }).id, "telemetry");
});

test("applied but unverified changes go to history and verified or undone changes do not", () => {
  const change = { runId: "run-1", actionId: "security-hsts", findingIds: ["sec-hsts"], appliedAt: scan.at };
  assert.equal(nextWordPressAction({ ...context, recentChanges: [{ ...change, state: "unverified" }] }, view).target, "wordpress-changes");
  for (const state of ["verified", "undone"] as const) {
    assert.equal(nextWordPressAction({ ...context, recentChanges: [{ ...change, state }] }, view).id, "findings");
  }
});

test("newer verified results take precedence over an older finding, but a newer observation can surface it again", () => {
  const verified = {
    ...context,
    recentChanges: [{
      runId: "run-1",
      actionId: "security-hsts",
      findingIds: ["sec-hsts"],
      appliedAt: "2026-12-21T12:00:00Z",
      state: "verified" as const,
    }],
  };
  assert.equal(nextWordPressAction(verified, { ...view, findingIds: ["sec-hsts"], observedAt: scan.at }).id, "publicFindings");
  assert.equal(nextWordPressAction(verified, { ...view, findingIds: ["sec-hsts"], observedAt: "2026-12-22T12:00:00Z" }).id, "findings");
});

test("CSP reports, checklist findings and public scan findings link to their own workflows", () => {
  const testing = { ...context, csp: { mode: "report-only" as const, reports: 14, startedAt: scan.at } };
  assert.equal(nextWordPressAction(testing, view).target, "wordpress-csp");
  const action = nextWordPressAction(testing, { ...view, hasCspPanel: false });
  assert.equal(action.target, "wordpress-findings");
  assert.deepEqual(action.findingIds, ["perf-object-cache"]);
  const cleanView = { ...view, findingIds: [] };
  assert.equal(nextWordPressAction(context, { ...cleanView, cleanupFindingIds: ["wp-inactive-plugins"] }).target, "wordpress-cleanup");
  assert.equal(nextWordPressAction(context, cleanView).id, "publicFindings");
  assert.equal(nextWordPressAction({ ...context, scan: null }, cleanView).id, "firstScan");
  assert.equal(nextWordPressAction({ ...context, scan: null }, { ...cleanView, scanPhase: "error" }).id, "retryScan");
  assert.equal(nextWordPressAction({ ...context, scan: { ...scan, issueCount: 0 } }, cleanView).id, "maintain");
});
