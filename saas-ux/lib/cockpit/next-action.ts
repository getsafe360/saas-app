import type { StoredScan } from "./stored";
import type { SiteScanState } from "./useSiteScan";
import type { SiteConnectionStatus } from "@/lib/wordpress/connection-status";

export interface WebsiteIntelligence {
  site: { id: string; url: string; name: string; cms: string; connection: SiteConnectionStatus };
  scan: ({ source: "public-scan" } & StoredScan) | null;
  wordpress: {
    source: "wordpress-connector";
    observedAt: string;
    securityScore: number | null;
    capabilities: Record<string, boolean>;
    findings: { id: string; severity: "critical" | "high" | "medium" | "low" }[] | null;
  } | null;
  csp: { mode: "report-only" | "enforced"; startedAt: string; reports: number | null } | null;
  activeJob: "scan" | "fix" | null;
  pendingWordPressApprovals: string[];
  recentChanges: {
    runId: string;
    actionId: string;
    findingIds: string[];
    appliedAt: string;
    state: "verified" | "unverified" | "undone";
  }[];
}

type CockpitInputs = {
  scan: StoredScan | null;
  scanPhase: SiteScanState["phase"];
  connection: SiteConnectionStatus;
  cms: string;
  canFix: boolean;
  fixState?: { running: boolean; done: number; total: number };
};

/** Preserve the cockpit's existing workflow and CTA order. */
export function nextCockpitAction({ scan, scanPhase, connection, cms, canFix, fixState }: CockpitInputs) {
  if (scanPhase === "running") return "scanning";
  if (scanPhase === "error") return "failed";
  if (fixState?.running) return "fixing";
  if (scan && fixState && fixState.total > 0 && fixState.done === fixState.total) return "fixed";
  if (cms === "wordpress" && (connection === "error" || connection === "reconnecting")) return "reconnect";
  if (!scan) return "firstScan";
  if (scan.issueCount > 0) {
    if (connection !== "connected") return "found";
    if (canFix && scan.fixableCount > 0) return "fix";
    return "review";
  }
  return connection === "connected" ? "allGood" : "noIssues";
}

export const WORDPRESS_ACTIONS = {
  scanning: { kind: "wait", target: null },
  fixing: { kind: "wait", target: null },
  connect: { kind: "navigate", target: "connection-card" },
  reconnect: { kind: "navigate", target: "connection-card" },
  approval: { kind: "review", target: "wordpress-admin" },
  verify: { kind: "verify", target: "wordpress-changes" },
  csp: { kind: "review", target: "wordpress-csp" },
  cleanup: { kind: "review", target: "wordpress-cleanup" },
  findings: { kind: "review", target: "wordpress-findings" },
  telemetry: { kind: "navigate", target: "connection-card" },
  firstScan: { kind: "navigate", target: "scan" },
  retryScan: { kind: "navigate", target: "scan" },
  publicFindings: { kind: "review", target: "report" },
  maintain: { kind: "navigate", target: "scan" },
} as const;

type WordPressActionId = keyof typeof WORDPRESS_ACTIONS;

/** The same action IDs can be offered in text or voice. Clients bind them to existing controls. */
export function nextWordPressAction(context: WebsiteIntelligence, view: {
  scanPhase: SiteScanState["phase"];
  hasChecklist: boolean;
  hasCspPanel: boolean;
  hasLiveTelemetry: boolean;
  observedAt?: string;
  findingIds: string[];
  cleanupFindingIds: string[];
}) {
  const { site, activeJob, pendingWordPressApprovals, recentChanges, csp, scan } = context;
  const observation = Date.parse(view.observedAt ?? "");
  const verifiedSinceObservation = new Set(recentChanges
    .filter((change) => change.state === "verified" && Date.parse(change.appliedAt) >= observation)
    .flatMap((change) => change.findingIds));
  const remainingFindings = view.findingIds.filter((findingId) => !verifiedSinceObservation.has(findingId));
  let id: WordPressActionId;
  if (view.scanPhase === "running" || activeJob === "scan") id = "scanning";
  else if (activeJob === "fix") id = "fixing";
  else if (site.connection === "error" || site.connection === "reconnecting") id = "reconnect";
  else if (site.connection !== "connected") id = "connect";
  else if (pendingWordPressApprovals.length > 0) id = "approval";
  else if (!view.hasChecklist) id = "telemetry";
  else if (recentChanges.some((change) => change.state === "unverified")) id = "verify";
  else if (view.hasCspPanel && csp?.mode === "report-only" && (csp.reports ?? 0) > 0) id = "csp";
  else if (!view.hasLiveTelemetry) id = "telemetry";
  else if (remainingFindings.length > 0) id = "findings";
  else if (view.cleanupFindingIds.length > 0) id = "cleanup";
  else if (view.scanPhase === "error") id = "retryScan";
  else if (!scan) id = "firstScan";
  else if (scan.issueCount > 0) id = "publicFindings";
  else id = "maintain";
  const findingIds = id === "findings" ? remainingFindings : id === "cleanup" ? view.cleanupFindingIds : [];
  return { id, ...WORDPRESS_ACTIONS[id], findingIds };
}
