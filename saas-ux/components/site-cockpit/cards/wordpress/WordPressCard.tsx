// components/site-cockpit/cards/wordpress/WordPressCard.tsx
"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CockpitCard } from "../CockpitCard";
import { WordPressIcon } from "@/components/icons/WordPress";
import { useLocale, useTranslations } from "next-intl";
import { useWordPressConnection } from "./hooks/useWordPressConnection";
import { useWordPressPairing } from "./hooks/useWordPressPairing";
import { useFindingText } from "./hooks/useFindingText";
import { ConnectPreview } from "./components/EmptyStates/ConnectPreview";
import { problemIdsFrom } from "@/lib/wordpress/connect-preview";
import { NoWordPress } from "./components/EmptyStates/NoWordPress";
import { SiteDetailsPanel } from "./components/Analysis/SiteDetailsPanel";
import { SecurityOverview } from "./components/Analysis/SecurityOverview";
import { CleanupPanel } from "./components/Analysis/CleanupPanel";
import {
  HealthFindingsPanel,
  type ApplyOutcome,
  type UndoOutcome,
} from "./components/Analysis/HealthFindingsPanel";
import type { RemediationItem } from "@/lib/wordpress/remediation-result";
import { AppliedChangesPanel } from "./components/Analysis/AppliedChangesPanel";
import { CoreFilesReview } from "./components/Analysis/CoreFilesReview";
import { CspPanel } from "./components/Analysis/CspPanel";

/** Findings whose fixes replace or remove core files; the AI review explains them first. */
const CORE_FILE_FINDINGS = new Set(["red-flag-core-modifications", "red-flag-unexpected-core-files"]);
import type { WordPressCardProps } from "./types";
import type { WordPressHealthFinding } from "@/types/site-cockpit";

/** Health category → label key in wordpress.findings.categories. */
const CATEGORY_SCORE_LABEL: Record<string, string> = {
  security: "security",
  performance: "performance",
  stability: "stability",
  "seo-ux": "seoUx",
  "red-flags": "redFlags",
};
import { ConnectionBanner } from "./components/ConnectionStatus/ConnectionBanner";
import { ReconnectionModal } from "./components/ConnectionStatus/ReconnectionModal";

function WordPressDetails({ enabled, label, children }: {
  enabled: boolean;
  label: string;
  children: ReactNode;
}) {
  if (!enabled) return <>{children}</>;
  return (
    <details className="rounded-lg border border-[var(--border-default)]">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{label}</summary>
      <div className="space-y-3 px-4 pb-4">{children}</div>
    </details>
  );
}

export function WordPressCard({
  id,
  data,
  minimized,
  onToggleMinimize,
  editable,
  siteId,
  connectionStatus: initialStatus = "disconnected",
  lastConnected,
  agentMode = false,
  guided = false,
  awaitingApproval = false,
  pluginVersion,
}: WordPressCardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("SiteCockpit");
  const locale = useLocale();
  const findingText = useFindingText();
  // Bumped after the checklist applies or undoes, so Applied changes reloads.
  const [changesVersion, setChangesVersion] = useState(0);
  const refreshGuidance = useCallback(() => router.refresh(), [router]);
  const refreshChanges = () => {
    setChangesVersion((version) => version + 1);
    if (guided) router.refresh();
  };
  const [undoneElsewhere, setUndoneElsewhere] = useState<ReadonlySet<string>>(new Set());
  const markUndone = useCallback((runIds: string[]) => {
    setUndoneElsewhere((prev) => new Set([...prev, ...runIds]));
  }, []);
  const { wordpress, cms } = data;

  // Custom hooks handle all logic
  const connection = useWordPressConnection(
    initialStatus,
    lastConnected,
    siteId,
  );
  const pairing = useWordPressPairing(data.finalUrl, siteId);

  const hasTriggeredPostPairReconnect = useRef(false);

  useEffect(() => {
    if (pairing.pairingStatus !== "connected") {
      hasTriggeredPostPairReconnect.current = false;
      return;
    }

    if (hasTriggeredPostPairReconnect.current) return;
    hasTriggeredPostPairReconnect.current = true;

    connection.setShowReconnectFlow(false);
    void connection.handleReconnect();
  }, [
    pairing.pairingStatus,
    connection.handleReconnect,
    connection.setShowReconnectFlow,
  ]);

  // Hooks stay above the early returns so their order never changes between renders.
  const topRedFlags = useMemo(
    () =>
      (wordpress?.healthFindings ?? [])
        .filter(
          // Only observed problems: an unmeasured integrity check is not evidence of compromise.
          (finding) =>
            finding.category === "red-flags" &&
            (finding.status === "fail" || finding.status === "warning"),
        )
        .slice(0, 5),
    [wordpress?.healthFindings],
  );

  const analyzePath = useMemo(() => {
    if (!siteId) return null;

    const fallback = `/dashboard/sites/${siteId}/analyze`;
    if (!pathname) return fallback;

    const cockpitSegment = `/dashboard/sites/${siteId}/cockpit`;
    if (!pathname.includes(cockpitSegment)) return fallback;

    return pathname.replace(cockpitSegment, `/dashboard/sites/${siteId}/analyze`);
  }, [pathname, siteId]);

  const agentWorkspacePath = useMemo(() => {
    if (!siteId) return null;

    const fallback = `/dashboard/sites/${siteId}/wordpress-agent`;
    if (!pathname) return fallback;

    const cockpitSegment = `/dashboard/sites/${siteId}/cockpit`;
    if (pathname.includes(cockpitSegment)) {
      return pathname.replace(cockpitSegment, `/dashboard/sites/${siteId}/wordpress-agent`);
    }

    return pathname.includes(`/dashboard/sites/${siteId}/wordpress-agent`)
      ? pathname
      : fallback;
  }, [pathname, siteId]);

  // Not WordPress at all
  if (!wordpress && cms.type !== "wordpress") {
    return (
      <CockpitCard
        id={id}
        title={
          <div className="flex items-center gap-3">
            <WordPressIcon size={24} className="h-6 w-6 text-[var(--category-wordpress)]" />
            <span className="text-gray-400">{t("wordpress.notDetected")}</span>
          </div>
        }
        category="wordpress"
        minimized={minimized}
        onToggleMinimize={onToggleMinimize}
        editable={editable}
      >
        <NoWordPress siteUrl={data.finalUrl} detectedCMS={cms.type} />
      </CockpitCard>
    );
  }

  // WordPress detected but not paired. Any telemetry in `wordpress` is then inferred from the
  // public page, so it is never shown as live data.
  if (!wordpress || connection.connectionState.status !== "connected") {
    return (
      <CockpitCard
        id={id}
        title={
          <div className="flex items-center gap-3">
            <WordPressIcon size={24} className="h-6 w-6 text-[var(--category-wordpress)]" />
            <span className="text-[var(--category-wordpress)]">
              {t("wordpress.detected")}
            </span>
          </div>
        }
        category="wordpress"
        minimized={minimized}
        onToggleMinimize={onToggleMinimize}
        editable={editable}
      >
        <ConnectPreview
          domain={data.domain}
          problemIds={problemIdsFrom(data.summary.categoryInsights)}
          pluginVersion={pluginVersion}
        />
      </CockpitCard>
    );
  }

  const savedSnapshot = wordpress.connection?.status === "degraded";

  const handleApply = async (
    selectedFindings: WordPressHealthFinding[],
  ): Promise<ApplyOutcome> => {
    if (!siteId || connection.connectionState.status !== "connected") {
      connection.setShowReconnectFlow(true);
      return { ok: false, error: "notConnected" };
    }

    try {
      const healthResponse = await fetch(`/api/sites/${siteId}/health`, { cache: "no-store" });
      const health = await healthResponse.json().catch(() => ({}));
      if (!healthResponse.ok || health.healthy === false) {
        connection.setShowReconnectFlow(true);
        return { ok: false, error: "notConnected" };
      }

      const response = await fetch(`/api/sites/${siteId}/wordpress/remediate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locale,
          // The person ticked these themselves, and risky ones are never ticked in advance.
          safeMode: false,
          findings: selectedFindings.map((finding) => ({
            id: finding.id,
            actionId: finding.remediationActionId,
            title: finding.title,
            severity: finding.severity,
            category: finding.category,
            automationLevel: finding.automationLevel,
            safetyLevel: finding.safetyLevel,
          })),
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.success) {
        if (body?.error === "WORDPRESS_NOT_CONNECTED") {
          connection.setShowReconnectFlow(true);
          return { ok: false, error: "notConnected" };
        }
        console.warn("[WordPressCard] remediation failed", response.status, body?.error);
        return { ok: false, error: "apply" };
      }
      refreshChanges();
      return { ok: true, items: Array.isArray(body.items) ? (body.items as RemediationItem[]) : [] };
    } catch (error) {
      console.error("[WordPressCard] remediation failed", error);
      return { ok: false, error: "apply" };
    }
  };

  const handleUndo = async (runIds: string[]): Promise<UndoOutcome> => {
    if (!siteId) return { ok: false, error: "undo" };
    try {
      const response = await fetch(`/api/sites/${siteId}/wordpress/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionRunIds: runIds }),
      });
      const body = await response.json().catch(() => null);
      if (body?.error === "UNDO_NEWER_CHANGES_FIRST") return { ok: false, error: "undoNewerFirst" };
      const outcomes: Array<{ runId: string; status: string }> = Array.isArray(body?.outcomes) ? body.outcomes : [];
      if (outcomes.length === 0) return { ok: false, error: "undo" };
      refreshChanges();
      return {
        ok: true,
        undoneRunIds: outcomes.filter((o) => o.status === "rolled_back").map((o) => o.runId),
        failedRunIds: outcomes.filter((o) => o.status !== "rolled_back").map((o) => o.runId),
      };
    } catch (error) {
      console.error("[WordPressCard] undo failed", error);
      return { ok: false, error: "undo" };
    }
  };

  const handleRescan = () => {
    if (analyzePath) router.push(`${analyzePath}?source=wordpress-remediate`);
  };

  const cspFinding = (wordpress?.healthFindings ?? []).find((finding) => finding.id === "sec-csp");

  return (
    <CockpitCard
      id={id}
      title={
        <div className="flex items-center gap-3">
          <WordPressIcon size={24} className="h-6 w-6 text-[var(--category-wordpress)]" />
          <span className="text-[var(--category-wordpress)]">
            {agentMode ? t("wordpress.agentTitle") : t("wordpress.title")}
          </span>
        </div>
      }
      category="wordpress"
      score={wordpress.score ?? undefined}
      grade={wordpress.score === null ? undefined : wordpress.grade}
      scoreVisual="ring"
      minimized={minimized}
      onToggleMinimize={onToggleMinimize}
      editable={editable}
    >
      <ConnectionBanner
        connectionState={connection.connectionState}
        onReconnect={() => connection.setShowReconnectFlow(true)}
        onPairingSite={() => {
          pairing.setShowPairingFlow(true);
        }}
        onDisconnect={() => {
          void connection.handleDisconnect();
        }}
        isReconnecting={connection.isReconnecting}
        hasWordPressData={!!wordpress}
        hasSiteId={!!siteId}
      />

      {connection.showReconnectFlow && (
        <ReconnectionModal
          connectionState={connection.connectionState}
          onReconnect={connection.handleReconnect}
          onClose={() => connection.setShowReconnectFlow(false)}
          isReconnecting={connection.isReconnecting}
          siteUrl={data.finalUrl}
          pairing={pairing}
        />
      )}

      {/* WordPress Analysis Panels */}
      <div className="space-y-3">
        {!guided && <div className="flex items-center justify-between gap-2">
          <p className="text-sm" style={{ color: "var(--text-subtle)" }}>
            {agentMode ? t("wordpress.agentDescription") : t("wordpress.title")}
          </p>
          {!agentMode && agentWorkspacePath && (
            <button
              type="button"
              onClick={() => router.push(agentWorkspacePath)}
              className="rounded-md border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-white/5"
              style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
            >
              {t("wordpress.openWorkspace")}
            </button>
          )}
        </div>}

        {wordpress.categoryScores && (
          <WordPressDetails enabled={guided} label={t("wordpress.categoryScores")}>
          <div
            className="rounded-lg border p-3"
            style={{ borderColor: "var(--border-default)" }}
          >
            {!guided && <div
              className="text-xs mb-2"
              style={{ color: "var(--text-subtle)" }}
            >
              {t("wordpress.categoryScores")}
            </div>}
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              {Object.entries(wordpress.categoryScores).map(
                ([category, value]) => (
                  <div
                    key={category}
                    className="rounded-md px-2 py-1"
                    style={{ background: "var(--header-bg)" }}
                  >
                    <div style={{ color: "var(--text-subtle)" }}>
                      {t(`wordpress.findings.categories.${CATEGORY_SCORE_LABEL[category] ?? "security"}`)}
                    </div>
                    <div
                      className={
                        value === null
                          ? "text-[var(--text-subtle)]"
                          : value >= 80
                            ? "text-emerald-300"
                            : value >= 60
                              ? "text-yellow-300"
                              : "text-red-300"
                      }
                      title={value === null ? t("wordpress.telemetry.notMeasured") : undefined}
                    >
                      {value === null ? "—" : `${value}/100`}
                    </div>
                  </div>
                ),
              )}
            </div>
          </div>
          </WordPressDetails>
        )}

        {topRedFlags.length > 0 && (
          <div
            className="rounded-lg border p-3"
            style={{ borderColor: "rgba(248,113,113,0.45)" }}
          >
            <div className="text-xs mb-2" style={{ color: "var(--status-critical)" }}>{t("wordpress.topRedFlags")}</div>
            <ul className="space-y-1 text-xs">
              {topRedFlags.map((flag) => (
                <li key={flag.id} style={{ color: "var(--status-critical)" }}>
                  • {findingText.title(flag)}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div id={guided ? "wordpress-findings" : undefined} tabIndex={guided ? -1 : undefined} className={guided ? "scroll-mt-4" : "contents"}>
          <HealthFindingsPanel
            findings={wordpress.healthFindings ?? []}
            onApply={handleApply}
            onUndo={handleUndo}
            onRescan={handleRescan}
            externallyUndone={undoneElsewhere}
            currentScore={wordpress.score ?? undefined}
          />
        </div>

        {siteId && (
          <WordPressDetails enabled={guided} label={t("sparky.tools")}>
            {cspFinding && (
              <div id={guided ? "wordpress-csp" : undefined} tabIndex={guided ? -1 : undefined} className={guided ? "scroll-mt-4" : "contents"}>
                <CspPanel
                  siteId={siteId}
                  refreshKey={changesVersion + undoneElsewhere.size}
                  onStarted={refreshChanges}
                  onReportsRefreshed={guided ? refreshGuidance : undefined}
                  hasOwnPolicy={cspFinding.status === "pass"}
                />
              </div>
            )}
            <div id={guided ? "wordpress-cleanup" : undefined} tabIndex={guided ? -1 : undefined} className={guided ? "scroll-mt-4" : "contents"}>
              <CleanupPanel siteId={siteId} onRemoved={handleRescan} />
            </div>
            <div id={guided ? "wordpress-changes" : undefined} tabIndex={guided ? -1 : undefined} className={guided ? "scroll-mt-4" : "contents"}>
              <AppliedChangesPanel
                siteId={siteId}
                refreshKey={changesVersion}
                onUndo={handleUndo}
                onUndone={markUndone}
                onApprovalsRechecked={awaitingApproval ? refreshGuidance : undefined}
              />
            </div>
          </WordPressDetails>
        )}

        {siteId &&
          (wordpress.healthFindings ?? []).some(
            (finding) => CORE_FILE_FINDINGS.has(finding.id) && finding.status === "fail",
          ) && <CoreFilesReview siteId={siteId} />}

        {/* Details for reference, after the things to act on. */}
        <WordPressDetails enabled={guided} label={t("sparky.technicalDetails")}>
          <SiteDetailsPanel
            version={wordpress.version}
            recommendations={wordpress.recommendations}
            plugins={wordpress.plugins}
            savedSnapshot={savedSnapshot}
          />
          <SecurityOverview security={wordpress.security} />
        </WordPressDetails>
      </div>
    </CockpitCard>
  );
}
