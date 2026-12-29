import "server-only";

import { and, desc, eq, gte, inArray } from "drizzle-orm";
import type { getOwnedSite } from "@/lib/auth/site-access";
import { getDrizzle } from "@/lib/db/postgres";
import { scanJobs, fixJobs } from "@/lib/db/schema/jobs/scans";
import { wordpressActionRuns, wordpressSiteSnapshots } from "@/lib/db/schema/wordpress/agent";
import { readTestState, readViolations } from "@/lib/security/csp/reports";
import { toAppliedChanges } from "@/lib/wordpress/applied-changes";
import { isAwaitingApproval } from "@/lib/wordpress/approval-reconcile";
import { loadChangeRuns } from "@/lib/wordpress/change-runs";
import { siteConnectionStatus } from "@/lib/wordpress/connection-status";
import type { WordPressSiteSnapshot } from "@/lib/wordpress/types";
import type { WebsiteIntelligence } from "./next-action";
import { parseStoredSite } from "./stored";

/** Only call with a site row obtained through the ownership check. No connector calls or writes. */
export async function loadWebsiteIntelligence(
  site: NonNullable<Awaited<ReturnType<typeof getOwnedSite>>>,
): Promise<WebsiteIntelligence> {
  const db = getDrizzle();
  const { id } = site;
  const connection = siteConnectionStatus(site);
  const stored = parseStoredSite(site.lastScores);
  // Match the scan/fix cleanup job's timeout so a stalled worker cannot block guidance indefinitely.
  const since = new Date(Date.now() - 10 * 60 * 1000);
  const [snapshots, latestRuns, changeRuns, scans, fixes, csp] = await Promise.all([
    db.select({ snapshot: wordpressSiteSnapshots.snapshot, at: wordpressSiteSnapshots.createdAt })
      .from(wordpressSiteSnapshots).where(eq(wordpressSiteSnapshots.siteId, id))
      .orderBy(desc(wordpressSiteSnapshots.createdAt)).limit(1),
    db.selectDistinctOn([wordpressActionRuns.actionId], {
      id: wordpressActionRuns.id,
      actionId: wordpressActionRuns.actionId,
      status: wordpressActionRuns.status,
      startedAt: wordpressActionRuns.startedAt,
      resultPayload: wordpressActionRuns.resultPayload,
    }).from(wordpressActionRuns).where(eq(wordpressActionRuns.siteId, id))
      .orderBy(wordpressActionRuns.actionId, desc(wordpressActionRuns.startedAt), desc(wordpressActionRuns.id)),
    loadChangeRuns(db, id, 20),
    db.select({ id: scanJobs.id }).from(scanJobs).where(and(
      eq(scanJobs.siteId, id), inArray(scanJobs.status, ["running", "queued"]), gte(scanJobs.updatedAt, since),
    )).limit(1),
    db.select({ id: fixJobs.id }).from(fixJobs).where(and(
      eq(fixJobs.siteId, id), eq(fixJobs.status, "running"), gte(fixJobs.updatedAt, since),
    )).limit(1),
    connection === "connected" ? loadCspSummary(id) : null,
  ]);

  const [row] = snapshots;
  const snapshot = row?.snapshot as Partial<WordPressSiteSnapshot> | undefined;
  const runsById = new Map(changeRuns.map((run) => [run.id, run]));
  return {
    site: {
      id,
      url: site.siteUrl,
      name: stored.pageTitle ?? new URL(site.siteUrl).hostname,
      cms: site.cms ?? site.lastCms ?? "unknown",
      connection,
    },
    scan: stored.scan ? { source: "public-scan", ...stored.scan } : null,
    wordpress: row && snapshot ? {
      source: "wordpress-connector",
      observedAt: snapshot.inspectedAt ?? row.at.toISOString(),
      securityScore: snapshot.health?.categories?.security ?? null,
      capabilities: Object.fromEntries(Object.entries(snapshot.capabilities?.raw ?? {})
        .filter(([, enabled]) => typeof enabled === "boolean")),
      findings: snapshot.health?.problems?.map(({ id: findingId, severity }) => ({ id: findingId, severity })) ?? null,
    } : null,
    csp,
    activeJob: scans.length ? "scan" : fixes.length ? "fix" : null,
    pendingWordPressApprovals: latestRuns.filter(isAwaitingApproval).map((run) => run.actionId),
    recentChanges: toAppliedChanges(changeRuns).map((change) => ({
      runId: change.runId,
      actionId: change.actionId,
      findingIds: change.findingIds,
      appliedAt: change.appliedAt,
      state: change.state === "undone" ? "undone"
        : change.state === "active" && runsById.get(change.runId)?.verificationOk === true ? "verified"
        : "unverified",
    })),
  };
}

async function loadCspSummary(siteId: string): Promise<WebsiteIntelligence["csp"]> {
  try {
    const state = await readTestState(siteId);
    if (!state) return null;
    const reports = state.mode === "report-only"
      ? (await readViolations(siteId)).reduce((sum, report) => sum + report.count, 0)
      : null;
    return { mode: state.mode, startedAt: state.startedAt, reports };
  } catch (error) {
    console.warn("[website-intelligence] CSP summary unavailable", error);
    return null;
  }
}
