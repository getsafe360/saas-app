// components/site-cockpit/cards/CockpitCard.tsx
"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Accessibility,
  Bot,
  FileText,
  GripVertical,
  Loader2,
  Lock,
  Search,
  Shield,
  Wrench,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ScoreRing } from "@/components/ui/ScoreRing";
import type { CategoryTopFinding, CategoryType } from "@/types/site-cockpit";
import type { ComponentType, ReactNode } from "react";
import { useTranslations } from "next-intl";

interface CockpitCardProps {
  id: string;
  title: string | ReactNode;
  category: CategoryType;
  score?: number;
  /** "bar" (default) shows a progress bar under the title; "ring" shows the round counter used on the category scores card. */
  scoreVisual?: "bar" | "ring";
  grade?: string;
  minimized?: boolean;
  onToggleMinimize?: () => void;
  editable?: boolean;
  children: React.ReactNode;
  className?: string;
  stats?: {
    passed: number;
    warnings: number;
    criticalIssues: number;
    topIssues?: string[];
    /** Same problems as topIssues, with message keys for translation. */
    topFindings?: CategoryTopFinding[];
    /** The full scan's count for this category; when set it replaces the passed/warnings/critical line. */
    scanIssues?: number;
    scanFixable?: number;
  };
  onOptimize?: () => void;
  optimizing?: boolean;
  /** Nothing here can be fixed automatically: show an "advice only" note instead of a button. */
  advisory?: boolean;
  /** Fixing needs a connected site: show a "connect to fix" button that calls this. */
  onUnlock?: () => void;
}

const CATEGORY_STYLES: Record<
  CategoryType,
  {
    color: string;
    glow: string;
    icon: ComponentType<{ className?: string }>;
    scorePillBg: string;
  }
> = {
  performance: {
    color: "var(--category-performance)",
    glow: "0 0 30px rgba(16,185,129,0.15)",
    icon: Zap,
    scorePillBg: "oklch(from var(--category-performance) l c h / 0.12)",
  },
  security: {
    color: "var(--category-security)",
    glow: "0 0 30px rgba(239,68,68,0.15)",
    icon: Shield,
    scorePillBg: "oklch(from var(--category-security) l c h / 0.12)",
  },
  seo: {
    color: "var(--category-seo)",
    glow: "0 0 30px rgba(59,130,246,0.15)",
    icon: Search,
    scorePillBg: "oklch(from var(--category-seo) l c h / 0.12)",
  },
  accessibility: {
    color: "var(--category-accessibility)",
    glow: "0 0 30px rgba(20,184,166,0.18)",
    icon: Accessibility,
    scorePillBg: "oklch(from var(--category-accessibility) l c h / 0.12)",
  },
  content: {
    color: "var(--category-content)",
    glow: "0 0 30px rgba(255,111,94,0.18)",
    icon: FileText,
    scorePillBg: "oklch(from var(--category-content) l c h / 0.12)",
  },
  tech: {
    color: "var(--category-tech)",
    glow: "0 0 30px rgba(249,115,22,0.15)",
    icon: Wrench,
    scorePillBg: "oklch(from var(--category-tech) l c h / 0.12)",
  },
  wordpress: {
    color: "var(--category-wordpress)",
    glow: "0 0 30px rgba(33,117,155,0.15)",
    icon: Wrench,
    scorePillBg: "oklch(from var(--category-wordpress) l c h / 0.12)",
  },
  geo: {
    color: "var(--category-geo)",
    glow: "0 0 30px rgba(147,51,234,0.18)",
    icon: Bot,
    scorePillBg:
      "linear-gradient(135deg, oklch(from var(--category-geo) l c h / 0.22), oklch(from var(--category-seo) l c h / 0.16))",
  },
};

const DEFAULT_STYLES = {
  color: "var(--text-subtle)",
  glow: "0 0 30px rgba(107,114,128,0.15)",
  icon: Wrench,
  scorePillBg: "oklch(from var(--color-neutral-400) l c h / 0.12)",
};

export function CockpitCard({
  id,
  title,
  category,
  score,
  scoreVisual = "bar",
  grade,
  minimized = false,
  editable = true,
  children,
  className,
  stats,
  onOptimize,
  optimizing,
  advisory,
  onUnlock,
}: CockpitCardProps) {
  const t = useTranslations("SiteCockpit");
  const tFindings = useTranslations("Findings");
  const topIssues: Array<{ text: string; critical: boolean }> = stats?.topFindings?.length
    ? stats.topFindings.map((finding) => ({
        text:
          finding.messages?.title && tFindings.has(finding.messages.title)
            ? tFindings(finding.messages.title)
            : finding.title,
        critical: finding.critical,
      }))
    : (stats?.topIssues ?? []).map((text, i) => ({ text, critical: i < (stats?.criticalIssues ?? 0) }));
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: !editable });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const styles = CATEGORY_STYLES[category] || DEFAULT_STYLES;
  const CategoryIcon = styles.icon;

  return (
    <div
      ref={setNodeRef}
      id={`card-${id}`}
      style={style}
      className={cn(
        "relative group h-full scroll-mt-24",
        isDragging && "z-50 opacity-50",
        className,
      )}
    >
      <div
        className={cn(
          "relative flex h-full flex-col overflow-hidden rounded-2xl backdrop-blur-xl bg-gray-900/40 border transition-all duration-300",
          isDragging && "scale-105",
        )}
        style={{
          borderColor: `oklch(from ${styles.color} l c h / 0.35)`,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.borderColor = `oklch(from ${styles.color} l c h / 0.58)`;
          e.currentTarget.style.boxShadow = styles.glow;
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.borderColor = `oklch(from ${styles.color} l c h / 0.35)`;
          e.currentTarget.style.boxShadow = "none";
        }}
      >
        {/* ── Header ── */}
        <div className="flex items-center justify-between p-6 pb-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            {typeof title === "string" ? (
              <>
                <span
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg"
                  style={{
                    background: `oklch(from ${styles.color} l c h / 0.12)`,
                    color: styles.color,
                  }}
                >
                  <CategoryIcon className="h-4 w-4" />
                </span>
                <h3 className="text-xl font-bold text-white truncate">
                  {title}
                </h3>
              </>
            ) : (
              <h3 className="text-xl font-bold truncate">{title}</h3>
            )}
          </div>

          <div className="ml-4 flex items-center gap-3">
            {score !== undefined && scoreVisual === "ring" && (
              <div className="flex items-center gap-2" title={`${score}/100`}>
                <ScoreRing score={score} color={styles.color} size={48} labelClassName="text-xs" />
                {grade && (
                  <span className="text-2xl font-bold" style={{ color: styles.color }}>
                    {grade}
                  </span>
                )}
              </div>
            )}
            {score !== undefined && scoreVisual === "bar" && grade && (
              <div
                className="flex items-center gap-2 px-3 py-1 rounded-full border backdrop-blur-sm"
                style={{
                  background: styles.scorePillBg,
                  borderColor: `oklch(from ${styles.color} l c h / 0.45)`,
                }}
              >
                <span
                  className="text-2xl font-bold"
                  style={{ color: styles.color }}
                >
                  {grade}
                </span>
                <span className="text-sm text-gray-400">({score}/100)</span>
              </div>
            )}

            {editable && (
              <button
                {...attributes}
                {...listeners}
                className="cursor-grab active:cursor-grabbing text-gray-600 hover:text-gray-400 transition-colors"
                aria-label="Drag to reorder"
              >
                <GripVertical className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>

        {/* ── Score bar ── */}
        {score !== undefined && scoreVisual === "bar" && !minimized && (
          <div className="px-6 pb-4">
            <div className="relative h-2 bg-gray-800/50 rounded-full overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 rounded-full transition-all duration-500"
                style={{
                  width: `${score}%`,
                  background: styles.color,
                }}
              />
            </div>
          </div>
        )}

        {!minimized && (
          <>
            {/* ── Stats line ── */}
            {stats && (
              <div
                className="px-6 pb-3 text-xs"
                style={{ color: "var(--text-subtle)" }}
              >
                {stats.scanIssues !== undefined ? (
                  stats.scanIssues === 0 ? (
                    t("focus.allClear")
                  ) : (
                    <>
                      {t("focus.issues", { count: stats.scanIssues })}
                      {(stats.scanFixable ?? 0) > 0 && <> · {t("focus.fixable", { count: stats.scanFixable ?? 0 })}</>}
                    </>
                  )
                ) : (
                  <>
                    {t("summary.passed")}: {stats.passed} · {t("summary.warnings")}: {stats.warnings} ·{" "}
                    {t("summary.criticalIssues")}: {stats.criticalIssues}
                  </>
                )}
              </div>
            )}

            {/* ── Top issues with severity dots ── */}
            {topIssues.length > 0 && (
              <div className="px-6 pb-4 space-y-1.5">
                {topIssues.map((issue, i) => {
                  const isCritical = issue.critical;
                  return (
                    <div key={i} className="flex items-start gap-2">
                      <span
                        className={cn(
                          "mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full",
                          isCritical ? "bg-red-400" : "bg-amber-400",
                        )}
                      />
                      <span
                        className="text-xs leading-relaxed"
                        style={{ color: "var(--text-subtle)" }}
                      >
                        {issue.text}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── Card body ── */}
            <div className="flex-1 px-6 pb-4">{children}</div>

            {/* ── Footer: fix button, connect prompt, or advice-only note ── */}
            {!onOptimize && onUnlock && (
              <div className="px-6 pb-6 pt-2">
                <button
                  className="w-full rounded-xl px-3 py-2.5 text-sm font-semibold border transition-colors cursor-pointer inline-flex items-center justify-center gap-2 hover:bg-white/5"
                  style={{
                    borderColor: "var(--border-default)",
                    color: "var(--text-subtle)",
                  }}
                  onClick={onUnlock}
                >
                  <Lock className="h-3.5 w-3.5" />
                  {t("card.connectToFix")}
                </button>
              </div>
            )}
            {!onOptimize && !onUnlock && advisory && (
              <div
                className="px-6 pb-6 pt-2 text-xs"
                style={{ color: "var(--text-subtle)" }}
              >
                {t("card.adviceOnly")}
              </div>
            )}

            {/* ── Optimize button pinned to bottom ── */}
            {onOptimize && (
              <div className="px-6 pb-6 pt-2">
                <button
                  className="group/btn w-full rounded-xl px-3 py-2.5 text-sm font-semibold border transition-all duration-200 cursor-pointer"
                  style={{
                    borderColor: `oklch(from ${styles.color} l c h / 0.45)`,
                    background: `oklch(from ${styles.color} l c h / 0.10)`,
                    color: styles.color,
                  }}
                  onMouseEnter={(e) => {
                    const el = e.currentTarget;
                    el.style.background = `oklch(from ${styles.color} l c h / 0.20)`;
                    el.style.borderColor = `oklch(from ${styles.color} l c h / 0.70)`;
                    el.style.boxShadow = styles.glow;
                  }}
                  onMouseLeave={(e) => {
                    const el = e.currentTarget;
                    el.style.background = `oklch(from ${styles.color} l c h / 0.10)`;
                    el.style.borderColor = `oklch(from ${styles.color} l c h / 0.45)`;
                    el.style.boxShadow = "none";
                  }}
                  onClick={onOptimize}
                  disabled={optimizing}
                >
                  {optimizing ? (
                    <span className="inline-flex items-center justify-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {t("common.loading")}
                    </span>
                  ) : (
                    (stats?.scanFixable ?? 0) > 0
                      ? t("card.fixCount", { count: stats?.scanFixable ?? 0 })
                      : t("actions.optimize")
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
