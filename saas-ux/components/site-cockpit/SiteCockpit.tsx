// components/site-cockpit/SiteCockpit.tsx
"use client";

import {
  useState,
  useCallback,
  useTransition,
  useEffect,
  useRef,
  type ComponentType,
} from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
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
import { LoopProgressPanel } from "@/components/optimization/LoopProgressPanel";
import { PerformanceCard } from "./cards/PerformanceCard";
import { SecurityCard } from "./cards/SecurityCard";
import { SEOCard } from "./cards/SEOCard";
import { AccessibilityCard } from "./cards/AccessibilityCard";
import { ContentCard } from "./cards/ContentCard";
import { SiteSummaryCard } from "./cards/SiteSummaryCard";
import { ConnectionCard } from "./cards/ConnectionCard";
import { ReportCard } from "./cards/ReportCard";
import { OverallScoreHero } from "./OverallScoreHero";
import { NextStepBanner } from "./NextStepBanner";
import { FixPanel } from "./FixPanel";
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
import type { SiteCockpitResponse } from "@/types/site-cockpit";
import type { ConnectionStatus } from "./cards/wordpress/types";
import type { PlanName } from "@/lib/plans/config";
import type {
  CockpitLayoutData,
  CockpitCardLayout,
} from "@/lib/db/schema/features/cockpit-layouts";

type OptimizeCategory =
  | "performance"
  | "security"
  | "seo"
  | "accessibility"
  | "content"
  | "wordpress";

interface SiteCockpitProps {
  data: SiteCockpitResponse;
  siteId?: string;
  editable?: boolean;
  initialLayout?: CockpitLayoutData;
  siteSummary?: string;
  wordpressConnectionStatus?: ConnectionStatus;
  wordpressLastConnected?: string;
  wordpressOnly?: boolean;
  wpVersion?: string;
  pluginVersion?: string;
  hasAppliedFixes?: boolean;
  planName?: PlanName;
  scan?: StoredScan | null;
  scanState?: SiteScanState;
  onScan?: () => void;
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
  wpVersion,
  pluginVersion,
  hasAppliedFixes,
  planName = "free",
  scan = null,
  scanState = { phase: "idle" },
  onScan = () => {},
}: SiteCockpitProps) {
  const t = useTranslations("SiteCockpit");
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const locale = (params.locale as string) || "en";

  const [cards, setCards] = useState<CardConfig[]>(() =>
    layoutToCards(initialLayout || DEFAULT_LAYOUT),
  );
  const [optimizingCategory, setOptimizingCategory] =
    useState<OptimizeCategory | null>(null);

  // Autonomous loop state
  const [activeLoopId, setActiveLoopId] = useState<string | null>(null);
  const [activeLoopCategory, setActiveLoopCategory] = useState<string | null>(null);

  const [, startTransition] = useTransition();
  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  const autoOptimizeTriggered = useRef<string | null>(null);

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

  const handleOptimizeCategory = useCallback(
    async (category: OptimizeCategory) => {
      if (!siteId) return;

      // Start autonomous optimization loop for all categories
      setOptimizingCategory(category);
      setActiveLoopId(null);
      setActiveLoopCategory(category);

      try {
        const res = await fetch(`/api/sites/${siteId}/optimization-loops`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category }),
        });

        if (res.ok) {
          const { loopId } = await res.json();
          setActiveLoopId(loopId);
        } else {
          const err = await res.json().catch(() => ({}));
          // Connector unavailable — fall back for SEO to the analysis page
          if (err?.code === "connector_unavailable" && category === "seo") {
            setOptimizingCategory(null);
            setActiveLoopCategory(null);
            router.push(`/${locale}/dashboard/sites/${siteId}/seo-analysis`);
          } else if (err?.code === "no_scan_data" && category === "seo") {
            setOptimizingCategory(null);
            setActiveLoopCategory(null);
            router.push(`/${locale}/dashboard/sites/${siteId}/seo-analysis`);
          } else {
            console.error("[SiteCockpit] Loop start error:", err);
            setOptimizingCategory(null);
            setActiveLoopCategory(null);
          }
        }
      } catch (err) {
        console.error("[SiteCockpit] Failed to start optimization loop", err);
        setOptimizingCategory(null);
        setActiveLoopCategory(null);
      }
    },
    [siteId, locale, router],
  );

  // Auto-start optimization when ?category= is present in URL (e.g. from sidebar links).
  // Track last processed key so re-clicking a different category on the same mounted page works.
  useEffect(() => {
    const category = searchParams.get("category") as OptimizeCategory | null;
    const validCategories: OptimizeCategory[] = ["performance", "security", "seo", "accessibility", "content", "wordpress"];
    if (!category || !validCategories.includes(category) || !siteId) return;
    const key = `${siteId}:${category}`;
    if (autoOptimizeTriggered.current === key) return;
    autoOptimizeTriggered.current = key;
    void handleOptimizeCategory(category);
  }, [searchParams, siteId, handleOptimizeCategory]);

  const isWordPress = data.cms.type === "wordpress";
  const isConnected = wordpressConnectionStatus === "connected";
  // Automatic fixes need a paired WordPress connector; everything else is advice for now.
  const canFix = isConnected && isWordPress;
  // Only a WordPress site that is not connected yet can unlock fixes by connecting; any other
  // site gets advice it applies itself, so it is never told to "connect to fix".
  const wordpressLocked = isWordPress && !isConnected;
  const showFixPanel = !!siteId && !wordpressOnly && canFix && !!scan && scan.fixableCount > 0;
  const [fixRun, setFixRun] = useState(0);
  const [fixedNow, setFixedNow] = useState(false);
  const startFixing = useCallback(() => {
    setFixRun((n) => n + 1);
    document.getElementById("fix-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  // Links such as the sidebar's "Connect now" land on #connection-card, which only
  // exists once the analysis has loaded, so the browser cannot scroll there itself.
  useEffect(() => {
    if (window.location.hash !== "#connection-card") return;
    const timer = window.setTimeout(() => {
      document.getElementById("connection-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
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
      if (card.id === "optimization") {
        return !!optimizingCategory;
      }

      return card.id === "wordpress" && isWordPress;
    }

    // WordPress telemetry only exists for a paired site. Before that the connection card
    // above is the single place to connect, so no half-empty WordPress card is shown.
    if (card.id === "wordpress") {
      return isWordPress && isConnected;
    }

    // Optimization card: only when any category optimization is active
    if (card.id === "optimization") {
      return !!optimizingCategory;
    }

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

  return (
    <div
      className="min-h-screen"
      style={{ background: "var(--background-default)" }}
    >
      <OverallScoreHero
        summary={data.summary}
        domain={data.domain}
        finalUrl={data.finalUrl}
        metaTitle={data.meta?.title}
        wordpressScore={isConnected ? (data.wordpress?.score ?? undefined) : undefined}
        cms={data.cms}
        onSelectCategory={wordpressOnly ? undefined : selectFromHero}
        hideCategoryScores={!wordpressOnly && focusTabs.length > 1}
        scanCounts={scan ? { issues: scan.issueCount, fixable: scan.fixableCount } : undefined}
      />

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
              onFix={showFixPanel ? startFixing : undefined}
            />
          </div>
        )}

        {showFixPanel && siteId && scan && (
          <div className="mb-6">
            <FixPanel siteId={siteId} locale={locale} scan={scan} runRequest={fixRun} onRescan={onScan} onFixed={() => setFixedNow(true)} />
          </div>
        )}

        {/* AI Site Summary — shown between hero and card grid when available */}
        {siteSummary && !wordpressOnly && (
          <div className="mb-6">
            <SiteSummaryCard summary={siteSummary} />
          </div>
        )}

        {/* The WordPress page: what it is for, above the connection steps */}
        {wordpressOnly && (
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
        {siteId && (wordpressOnly || !isWordPress || isConnected) && (
          <div id="connection-card" className="mb-6 scroll-mt-4">
            <ConnectionCard
              siteId={siteId}
              siteUrl={data.finalUrl}
              cmsType={data.cms.type}
              connectionStatus={wordpressConnectionStatus}
              lastConnected={wordpressLastConnected}
              wpVersion={wpVersion}
              pluginVersion={pluginVersion}
            />
          </div>
        )}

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
            {/* Autonomous loop progress panel */}
            {activeLoopId && activeLoopCategory && (
              <div className="mb-6">
                <LoopProgressPanel
                  loopId={activeLoopId}
                  category={activeLoopCategory}
                  onClose={() => {
                    setActiveLoopId(null);
                    setActiveLoopCategory(null);
                    setOptimizingCategory(null);
                  }}
                  onComplete={() => {
                    setOptimizingCategory(null);
                  }}
                />
              </div>
            )}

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
                      onOptimize={canFix ? () => handleOptimizeCategory("security") : undefined}
                      optimizing={optimizingCategory === "security"}
                      onUnlock={wordpressLocked ? scrollToConnection : undefined}
                      advisory={!canFix && !wordpressLocked}
                    />
                  );
                }
                if (card.id === "seo") {
                  return (
                    <SEOCard
                      key={card.id}
                      data={data.seo}
                      stats={statsFor("seo", data.summary.categoryInsights?.seo)}
                      onOptimize={canFix ? () => handleOptimizeCategory("seo") : undefined}
                      optimizing={optimizingCategory === "seo"}
                      analysisHref={siteId ? `/dashboard/sites/${siteId}/seo-analysis` : undefined}
                      onUnlock={wordpressLocked ? scrollToConnection : undefined}
                      advisory={!canFix && !wordpressLocked}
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
