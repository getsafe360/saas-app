// components/site-cockpit/SiteCockpit.tsx
"use client";

import {
  useState,
  useCallback,
  useTransition,
  useEffect,
  type ComponentType,
} from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  DndContext,
  DragEndEvent,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { WordPressCard } from "./cards/wordpress/WordPressCard";
import { OptimizationCard } from "./cards/optimization";
import { PerformanceCard } from "./cards/PerformanceCard";
import { SecurityCard } from "./cards/SecurityCard";
import { SEOCard } from "./cards/SEOCard";
import { AccessibilityCard } from "./cards/AccessibilityCard";
import { ContentCard } from "./cards/ContentCard";
import { ConnectionCard } from "./cards/ConnectionCard";
import { ReportCard } from "./cards/ReportCard";
import { OverallScoreHero } from "./OverallScoreHero";
import { NextStepBanner } from "./NextStepBanner";
import { SparkyGuidance } from "./SparkyGuidance";
import type { WebsiteIntelligence } from "@/lib/cockpit/next-action";
import { FixPanel } from "./FixPanel";
import { NeedsYouList } from "./NeedsYouList";
import { CategoryFocusTabs, type FocusTab } from "./CategoryFocusTabs";
import {
  FOCUS_CATEGORIES,
  focusStorageKey,
  pickDefaultFocus,
  resolveFocus,
  type FocusCategory,
  type FocusSelection,
} from "@/lib/cockpit/focus";
import type { StoredScan } from "@/lib/cockpit/stored";
import type { SiteScanState } from "@/lib/cockpit/useSiteScan";
import { announceFocus } from "@/lib/cockpit/focusEvent";
import { wordpressPagePath } from "@/lib/wordpress/connection-status";
import type { SiteCockpitResponse } from "@/types/site-cockpit";
import type { ConnectionStatus } from "./cards/wordpress/types";
import type { PlanName } from "@/lib/plans/config";
import type {
  CockpitLayoutData,
  CockpitCardLayout,
} from "@/lib/db/schema/features/cockpit-layouts";

interface SiteCockpitProps {
  data: SiteCockpitResponse;
  siteId?: string;
  editable?: boolean;
  initialLayout?: CockpitLayoutData;
  siteSummary?: string;
  wordpressConnectionStatus?: ConnectionStatus;
  wordpressLastConnected?: string;
  wordpressOnly?: boolean;
  intelligence?: WebsiteIntelligence;
  wpVersion?: string;
  pluginVersion?: string;
  hasAppliedFixes?: boolean;
  planName?: PlanName;
  scan?: StoredScan | null;
  scanState?: SiteScanState;
  onScan?: () => void;
  onRefreshTelemetry?: () => void;
}

interface CardConfig {
  id: string;
  component: ComponentType<any>;
  visible: boolean;
  minimized: boolean;
  order: number;
}

const CARD_COMPONENTS: Record<string, ComponentType<any>> = {
  performance: PerformanceCard,
  security: SecurityCard,
  seo: SEOCard,
  accessibility: AccessibilityCard,
  content: ContentCard,
  wordpress: WordPressCard,
  optimization: OptimizationCard,
};

const DEFAULT_CARDS: CockpitCardLayout[] = [
  { id: "performance", visible: true, minimized: false, order: 1 },
  { id: "security", visible: true, minimized: false, order: 2 },
  { id: "seo", visible: true, minimized: false, order: 3 },
  { id: "accessibility", visible: true, minimized: false, order: 4 },
  { id: "content", visible: true, minimized: false, order: 5 },
  { id: "wordpress", visible: true, minimized: false, order: 6 },
  { id: "optimization", visible: true, minimized: false, order: 7 },
];

const DEFAULT_LAYOUT: CockpitLayoutData = {
  version: 1,
  cards: DEFAULT_CARDS,
};

function layoutToCards(layout: CockpitLayoutData): CardConfig[] {
  return layout.cards
    .sort((a, b) => a.order - b.order)
    .map((card) => ({
      id: card.id,
      component: CARD_COMPONENTS[card.id],
      visible: card.visible,
      minimized: card.minimized,
      order: card.order,
    }))
    .filter((card) => card.component);
}

function cardsToLayout(cards: CardConfig[]): CockpitLayoutData {
  return {
    version: 1,
    cards: cards.map((card, index) => ({
      id: card.id,
      visible: card.visible,
      minimized: card.minimized,
      order: index,
    })),
  };
}

export function SiteCockpit({
  data,
  siteId,
  editable = true,
  initialLayout,
  siteSummary,
  wordpressConnectionStatus = "disconnected",
  wordpressLastConnected,
  wordpressOnly = false,
  intelligence,
  wpVersion,
  pluginVersion,
  hasAppliedFixes,
  planName = "free",
  scan = null,
  scanState = { phase: "idle" },
  onScan = () => {},
  onRefreshTelemetry,
}: SiteCockpitProps) {
  const t = useTranslations("SiteCockpit");
  const params = useParams();
  const searchParams = useSearchParams();
  const locale = (params.locale as string) || "en";

  const [cards, setCards] = useState<CardConfig[]>(() =>
    layoutToCards(initialLayout || DEFAULT_LAYOUT),
  );

  // Autonomous loop state

  const [, startTransition] = useTransition();
  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  const saveLayout = useCallback(
    async (newCards: CardConfig[]) => {
      if (!editable) return;

      setSaveStatus("saving");

      try {
        const response = await fetch("/api/cockpit-layout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            siteId: siteId || null,
            layout: cardsToLayout(newCards),
          }),
        });

        if (!response.ok) {
          throw new Error("Failed to save layout");
        }

        setSaveStatus("saved");
        setTimeout(() => setSaveStatus("idle"), 2000);
      } catch (error) {
        console.error("Error saving layout:", error);
        setSaveStatus("error");
        setTimeout(() => setSaveStatus("idle"), 3000);
      }
    },
    [siteId, editable],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      setCards((items) => {
        const oldIndex = items.findIndex((item) => item.id === active.id);
        const newIndex = items.findIndex((item) => item.id === over.id);
        const newOrder = arrayMove(items, oldIndex, newIndex);

        startTransition(() => {
          saveLayout(newOrder);
        });

        return newOrder;
      });
    }
  };

  const resetLayout = useCallback(async () => {
    const defaultCards = layoutToCards(DEFAULT_LAYOUT);
    setCards(defaultCards);

    try {
      await fetch(`/api/cockpit-layout${siteId ? `?siteId=${siteId}` : ""}`, {
        method: "DELETE",
      });
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus("idle"), 2000);
    } catch (error) {
      console.error("Error resetting layout:", error);
      setSaveStatus("error");
    }
  }, [siteId]);

  const isWordPress = data.cms.type === "wordpress";
  const isConnected = wordpressConnectionStatus === "connected";
  // Automatic fixes need a paired WordPress connector; everything else is advice for now.
  const canFix = isConnected && isWordPress;
  // Only a WordPress site that is not connected yet can unlock fixes by connecting; any other
  // site gets advice it applies itself, so it is never told to "connect to fix".
  const wordpressLocked = isWordPress && !isConnected;
  const showFixPanel = !!siteId && !wordpressOnly && canFix && !!scan && scan.fixableCount > 0;
  const [fixRun, setFixRun] = useState<{ id: number; category?: string }>({ id: 0 });
  // A card's button fixes that category's automatic issues; with none, the card only advises.
  const fixHandler = (category: string) =>
    showFixPanel && (scan?.categoryCounts?.[category]?.fixable ?? 0) > 0 ? () => startFixing(category) : undefined;
  const [fixedNow, setFixedNow] = useState(false);
  const [needsCount, setNeedsCount] = useState(0);
  const [fixState, setFixState] = useState<{ running: boolean; done: number; total: number }>({ running: false, done: 0, total: 0 });
  const startFixing = useCallback((category?: string) => {
    setFixRun((prev) => ({ id: prev.id + 1, category }));
    document.getElementById("fix-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  // Links such as the sidebar's "Connect now" land on #connection-card, which only
  // exists once the analysis has loaded, so the browser cannot scroll there itself.
  useEffect(() => {
    if (window.location.hash !== "#connection-card") return;
    const timer = window.setTimeout(() => {
      const connection = document.getElementById("connection-card");
      if (connection instanceof HTMLDetailsElement) connection.open = true;
      connection?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 100);
    return () => window.clearTimeout(timer);
  }, []);

  const scrollToConnection = useCallback(() => {
    document
      .getElementById("connection-card")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const visibleCards = cards.filter((card) => {
    if (!card.visible) return false;

    if (wordpressOnly) {
      if (card.id === "optimization") return false;

      return card.id === "wordpress" && isWordPress;
    }

    // WordPress telemetry only exists for a paired site. Before that the connection card
    // above is the single place to connect, so no half-empty WordPress card is shown.
    if (card.id === "wordpress") {
      return isWordPress && isConnected;
    }

    // The old optimization card is gone: fixes run in the fix panel below the next step.
    if (card.id === "optimization") return false;

    return true;
  });

  // ── One category at a time ────────────────────────────────────────────────
  const focusTabs: FocusTab[] = visibleCards
    .filter((card): card is CardConfig & { id: FocusCategory } =>
      (FOCUS_CATEGORIES as ReadonlyArray<string>).includes(card.id),
    )
    .map((card) => {
      if (card.id === "wordpress") {
        const problems = (data.wordpress?.healthFindings ?? []).filter(
          (f) => f.status === "fail" || f.status === "warning",
        );
        const critical = problems.filter(
          (f) => f.status === "fail" && (f.severity === "critical" || f.severity === "high"),
        ).length;
        return {
          id: card.id,
          score: data.summary.categoryScores.wordpress ?? data.wordpress?.score ?? null,
          critical,
          warnings: problems.length - critical,
        };
      }
      const insights = data.summary.categoryInsights?.[card.id];
      const counted = scan?.categoryCounts?.[card.id];
      // A scanned category with no issues is absent from the counts: that means all clear.
      const scanned = !!scan?.categoryCounts && scan.categoryScores?.[card.id as "seo"] !== undefined;
      return {
        id: card.id,
        ...(counted
          ? { scanIssues: counted.issues, scanFixable: counted.fixable }
          : scanned
            ? { scanIssues: 0, scanFixable: 0 }
            : scan && !scan.categoryCounts && scan.categoryScores?.[card.id as "seo"] !== undefined
              ? { countsUnknown: true }
              : {}),
        score: data.summary.categoryScores[card.id] ?? null,
        critical: insights?.criticalIssues ?? 0,
        warnings: insights?.warnings ?? 0,
      };
    });
  // The scan's issue count replaces the quick check's passed/warnings/critical line in each card,
  // so the card agrees with its tile and the banner.
  const statsFor = <T extends object>(category: string, insights: T | undefined) => {
    if (!insights) return insights;
    const counted = scan?.categoryCounts?.[category];
    const scanned = !!scan?.categoryCounts && scan.categoryScores?.[category as "seo"] !== undefined;
    return counted
      ? { ...insights, scanIssues: counted.issues, scanFixable: counted.fixable }
      : scanned
        ? { ...insights, scanIssues: 0, scanFixable: 0 }
        : insights;
  };
  const defaultFocus = pickDefaultFocus(focusTabs);
  const focusIds = focusTabs.map((tab) => tab.id);
  // null until the viewer picks; the default is computed the same way on server and client.
  const [focusChoice, setFocusChoice] = useState<FocusSelection | null>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(focusStorageKey(siteId));
      if (stored && stored !== "all") setFocusChoice(stored as FocusSelection);
    } catch {
      // Storage unavailable (private mode, blocked): keep the default.
    }
  }, [siteId]);

  const focus: FocusSelection = wordpressOnly
    ? "all"
    : resolveFocus(focusChoice, focusIds, defaultFocus);

  // The sidebar highlights what the page shows, including the weakest category it opens on.
  useEffect(() => {
    if (wordpressOnly || !siteId) return;
    announceFocus({ siteId, focus });
    return () => announceFocus(null);
  }, [siteId, focus, wordpressOnly]);

  const selectFocus = useCallback(
    (selection: FocusSelection) => {
      setFocusChoice(selection);
      try {
        window.localStorage.setItem(focusStorageKey(siteId), selection);
      } catch {
        // Not remembered; the choice still applies for this visit.
      }
    },
    [siteId],
  );

  // ?category= (sidebar links) opens that category as well as starting its optimization.
  useEffect(() => {
    const category = searchParams.get("category");
    if (category && (FOCUS_CATEGORIES as ReadonlyArray<string>).includes(category)) {
      setFocusChoice(category as FocusCategory);
    }
  }, [searchParams]);

  const selectFromHero = useCallback(
    (category: FocusCategory) => {
      selectFocus(category);
      document.getElementById("category-focus")?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [selectFocus],
  );

  // Hidden cards stay mounted, so switching tabs never discards a card's state
  // (fix results and Undo in the WordPress checklist, an optimization in flight).
  const isShown = (cardId: string) => focus === "all" || cardId === focus || cardId === "optimization";
  const guidance = wordpressOnly && isWordPress ? intelligence : undefined;
  const scoreHero = (
    <OverallScoreHero
      summary={data.summary}
      domain={data.domain}
      finalUrl={data.finalUrl}
      metaTitle={data.meta?.title}
      wordpressScore={isConnected ? (data.wordpress?.score ?? undefined) : undefined}
      cms={data.cms}
      onSelectCategory={wordpressOnly ? undefined : selectFromHero}
      hideCategoryScores={wordpressOnly ? !isConnected : focusTabs.length > 1}
      scanCounts={scan ? { issues: scan.issueCount, fixable: scan.fixableCount, passed: scan.passedCount } : undefined}
      connectedHref={!wordpressOnly && siteId && isWordPress && isConnected ? wordpressPagePath(siteId) : undefined}
    />
  );
  const connectionCard = siteId && (wordpressOnly || !isWordPress) && (
    <ConnectionCard
      siteId={siteId}
      siteUrl={data.finalUrl}
      cmsType={data.cms.type}
      connectionStatus={wordpressConnectionStatus}
      lastConnected={wordpressLastConnected}
      wpVersion={wpVersion}
      pluginVersion={pluginVersion}
      onHealthChecked={guidance ? onRefreshTelemetry : undefined}
    />
  );

  return (
    <div
      className="min-h-screen"
      style={{ background: "var(--background-default)" }}
    >
      {guidance ? (
        <div className="mx-auto max-w-7xl space-y-4 px-4 py-6 sm:px-6 lg:px-8">
          <SparkyGuidance context={guidance} wordpress={data.wordpress} scanState={scanState} onScan={onScan} />
          <details className="rounded-lg border border-[var(--border-default)]">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{t("sparky.siteHealth")}</summary>
            {scoreHero}
          </details>
        </div>
      ) : scoreHero}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* The one thing to do next (the WordPress page has its own flow) */}
        {siteId && !wordpressOnly && (
          <div
            // The sidebar's "Connect now" link lands here for a WordPress site that is not connected.
            id={isWordPress && !isConnected ? "connection-card" : undefined}
            className="mb-6 scroll-mt-4"
          >
            <NextStepBanner
              siteId={siteId}
              locale={locale}
              connectionStatus={wordpressConnectionStatus}
              cmsType={data.cms.type}
              scan={scan}
              scanState={scanState}
              onScan={onScan}
              onFix={showFixPanel ? () => startFixing() : undefined}
              fixState={showFixPanel ? fixState : undefined}
              summary={siteSummary}
              listBelow={needsCount > 0}
            >
              {showFixPanel && siteId && scan && (
                <FixPanel
                  embedded
                  siteId={siteId}
                  locale={locale}
                  scan={scan}
                  runRequest={fixRun}
                  onRescan={onScan}
                  onFixed={() => setFixedNow(true)}
                  onState={setFixState}
                />
              )}
              {scan && scanState.phase === "idle" && scan.issueCount > 0 && (
                // A site we cannot fix for you gets every issue as advice; otherwise only the rest.
                <NeedsYouList
                  scan={scan}
                  listAll={!isWordPress}
                  onRescan={onScan}
                  cspSiteId={siteId && isWordPress && isConnected ? siteId : undefined}
                  onCount={setNeedsCount}
                />
              )}
            </NextStepBanner>
          </div>
        )}

        {/* The WordPress page: what it is for, above the connection steps. Once connected, the same line sits in the WordPress card. */}
        {wordpressOnly && !isConnected && !guidance && (
          <div
            className="mb-6 rounded-2xl border p-5 backdrop-blur-sm"
            style={{
              borderColor: "var(--border-default)",
              background: "var(--header-bg)",
            }}
          >
            <div
              className="text-xs uppercase tracking-[0.18em]"
              style={{ color: "var(--text-subtle)" }}
            >
              {t("wordpress.agentEyebrow")}
            </div>
            <h2
              className="mt-2 text-2xl font-semibold"
              style={{ color: "var(--text-primary)" }}
            >
              {t("wordpress.agentTitle")}
            </h2>
            <p className="mt-2 text-sm" style={{ color: "var(--text-subtle)" }}>
              {t("wordpress.agentDescription")}
            </p>
          </div>
        )}

        {/* Connection Card — handles all connection methods */}
        {/* A connected WordPress site shows a small chip in the header instead; the full card lives on the WordPress page. */}
        {connectionCard && (guidance && isConnected ? (
          <details id="connection-card" tabIndex={-1} className="mb-6 scroll-mt-4 rounded-lg border border-[var(--border-default)]">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{t("sparky.connectionSettings")}</summary>
            {connectionCard}
          </details>
        ) : (
          <div id="connection-card" tabIndex={-1} className="mb-6 scroll-mt-4">
            {connectionCard}
          </div>
        ))}

        {editable && (
          <div className="mb-6">
            <div
              className="flex items-center justify-end gap-3 text-sm"
              style={{ color: "var(--text-subtle)" }}
            >
              {saveStatus === "saving" && <span>{t("common.loading")}</span>}
              {saveStatus === "saved" && <span>✓ {t("common.save")}</span>}
              {saveStatus === "error" && <span>✗ {t("common.error")}</span>}
              <button onClick={resetLayout} className="hover:underline">
                {t("common.refresh")}
              </button>
            </div>
          </div>
        )}
      </div>

      {!wordpressOnly && focusTabs.length > 1 && (
        <div id="category-focus" className="max-w-7xl mx-auto scroll-mt-4 px-4 sm:px-6 lg:px-8">
          <CategoryFocusTabs
            tabs={focusTabs}
            selected={focus}
            onSelect={selectFocus}
          />
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={visibleCards.filter((c) => isShown(c.id)).map((c) => c.id)}
          strategy={rectSortingStrategy}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12">
            <div
              className={
                focus === "all" && !wordpressOnly
                  ? "grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch"
                  : "grid grid-cols-1 gap-6"
              }
            >
              {visibleCards.map((card) => {
                const element = (() => {
                if (card.id === "performance") {
                  return (
                    <PerformanceCard
                      key={card.id}
                      data={data.performance}
                      stats={statsFor("performance", data.summary.categoryInsights?.performance)}
                      advisory
                    />
                  );
                }
                if (card.id === "security") {
                  return (
                    <SecurityCard
                      key={card.id}
                      data={data.security}
                      stats={statsFor("security", data.summary.categoryInsights?.security)}
                      onOptimize={fixHandler("security")}
                      onUnlock={wordpressLocked ? scrollToConnection : undefined}
                      advisory={!wordpressLocked}
                    />
                  );
                }
                if (card.id === "seo") {
                  return (
                    <SEOCard
                      key={card.id}
                      data={data.seo}
                      stats={statsFor("seo", data.summary.categoryInsights?.seo)}
                      onOptimize={fixHandler("seo")}
                      analysisHref={siteId ? `/dashboard/sites/${siteId}/seo-analysis` : undefined}
                      onUnlock={wordpressLocked ? scrollToConnection : undefined}
                      advisory={!wordpressLocked}
                    />
                  );
                }
                if (card.id === "accessibility") {
                  return (
                    <AccessibilityCard
                      key={card.id}
                      data={data.accessibility}
                      stats={statsFor("accessibility", data.summary.categoryInsights?.accessibility)}
                      advisory
                    />
                  );
                }

                if (card.id === "content") {
                  return (
                    <ContentCard
                      key={card.id}
                      data={data.content}
                      stats={statsFor("content", data.summary.categoryInsights?.content)}
                      advisory
                    />
                  );
                }

                if (card.id === "wordpress") {
                  return (
                    <WordPressCard
                      key={card.id}
                      id={card.id}
                      data={data}
                      siteId={siteId}
                      minimized={card.minimized}
                      editable={editable}
                      connectionStatus={wordpressConnectionStatus}
                      lastConnected={wordpressLastConnected}
                      agentMode={wordpressOnly}
                      guided={!!guidance}
                      awaitingApproval={!!guidance?.pendingWordPressApprovals.length}
                      pluginVersion={pluginVersion}
                    />
                  );
                }

                if (card.id === "optimization") {
                  return (
                    <OptimizationCard
                      key={card.id}
                      id={card.id}
                      data={data}
                      siteId={siteId}
                      minimized={card.minimized}
                      editable={editable}
                      siteName={data.domain}
                      connection={{
                        method: data.wordpress ? "wordpress" : "none",
                        status: data.wordpress ? "connected" : "disconnected",
                        wordpress: data.wordpress
                          ? {
                              siteId: siteId || "",
                              pluginVersion: "1.0.0",
                            }
                          : undefined,
                      }}
                      planName={planName}
                    />
                  );
                }

                return null;
                })();
                return (
                  // display: contents keeps the card a direct grid item when shown.
                  <div key={card.id} className={isShown(card.id) ? "contents" : "hidden"}>
                    {element}
                  </div>
                );
              })}
            </div>

            {/* Reports sit below the findings, not above them; offered once a fix has been applied (reports describe work that was done) */}
            {siteId && scan && (hasAppliedFixes || fixedNow) && (
              <div className="mb-6">
                <ReportCard
                  siteId={siteId}
                  siteName={data.domain}
                  planName={planName}
                />
              </div>
            )}

              </div>
        </SortableContext>
      </DndContext>

    </div>
  );
}
