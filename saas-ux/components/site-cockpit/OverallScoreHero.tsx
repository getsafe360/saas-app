"use client";

import { useMemo, useState, useEffect, type ComponentType } from "react";
import { useTranslations } from "next-intl";
import { Link as LocaleLink } from "@/navigation";
import {
  AlertCircle,
  CheckCircle,
  Globe,
  ShieldAlert,
  Zap,
  Shield,
  Search,
  Accessibility,
  FileText,
  Wrench,
} from "lucide-react";
import { getCMSInfo } from "@/components/analyzer/cms/cms-signatures";
import { WordPressIcon } from "@/components/icons/WordPress";
import { ScoreRing } from "@/components/ui/ScoreRing";
import type { Summary } from "@/types/site-cockpit";
import type { FocusCategory } from "@/lib/cockpit/focus";

interface OverallScoreHeroProps {
  summary: Summary;
  domain: string;
  finalUrl: string;
  metaTitle?: string;
  wordpressScore?: number;
  /** Opens a category in the cockpit; without it the arcs scroll to the card. */
  onSelectCategory?: (category: FocusCategory) => void;
  /** The category tabs below already show every score; skip the second row of arcs. */
  hideCategoryScores?: boolean;
  /** False while only saved scores are known (no passed/warning/critical counts yet). */
  showCounts?: boolean;
  /** From the latest scan: when given, the counts are the scan's, in one unit (issues). */
  scanCounts?: { issues: number; fixable: number; passed?: number };
  /** A paired site shows a small "Connected" chip that opens the connection details. */
  connectedHref?: string;
  cms?: {
    type: string;
    name?: string;
    version?: string;
  };
}

// ─── Mini arc for one category score ────────────────────────────────────────

interface CategoryArcProps {
  label: string;
  score: number;
  color: string;
  icon: ComponentType<{ className?: string; size?: number }>;
  /** Id of the card this arc jumps to when clicked. */
  targetId?: string;
  /** Takes precedence over targetId. */
  onSelect?: () => void;
}

function CategoryArc({ label, score, color, icon: Icon, targetId, onSelect }: CategoryArcProps) {
  const jump =
    onSelect ??
    (targetId
      ? () => document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "start" })
      : undefined);
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div
        className="relative h-14 w-14 cursor-default"
        onClick={jump}
        title={jump ? label : undefined}
        role={jump ? "button" : undefined}
        tabIndex={jump ? 0 : undefined}
        aria-label={jump ? `${label}: ${score}` : undefined}
        onKeyDown={
          jump
            ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  jump();
                }
              }
            : undefined
        }
        style={{ cursor: jump ? "pointer" : "default" }}
      >
        <ScoreRing score={score} color={color} />
      </div>
      <span
        className="inline-flex items-center gap-1 text-[10px] font-medium tracking-wide text-center leading-tight"
        style={{ color: "var(--text-subtle)" }}
      >
        <Icon className="h-3 w-3 shrink-0" size={12} />
        {label}
      </span>
    </div>
  );
}

// ─── Main component ──────────────────────────────────────────────────────────

export function OverallScoreHero({
  summary,
  domain,
  finalUrl,
  metaTitle,
  wordpressScore,
  cms,
  showCounts = true,
  scanCounts,
  connectedHref,
  onSelectCategory,
  hideCategoryScores,
}: OverallScoreHeroProps) {
  const t = useTranslations("SiteCockpit");
  const [imageError, setImageError] = useState(false);
  // The screenshot route cold-starts a browser and answers 204 when it fails, so the first
  // request can miss. Retry a couple of times before falling back to the globe.
  const [shotAttempt, setShotAttempt] = useState(0);

  // Animate the overall arc from 0 → real score on mount
  const [displayScore, setDisplayScore] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setDisplayScore(summary.overallScore), 80);
    return () => clearTimeout(timer);
  }, [summary.overallScore]);

  const screenshotUrl = useMemo(
    () =>
      `/api/screenshot?w=360&q=55&url=${encodeURIComponent(finalUrl)}${shotAttempt ? `&r=${shotAttempt}` : ""}`,
    [finalUrl, shotAttempt],
  );

  const cmsInfo = getCMSInfo((cms?.type || "custom") as any);
  const CmsIcon = typeof cmsInfo?.icon === "function" ? cmsInfo.icon : null;
  const hasMetaTitle = Boolean(metaTitle?.trim());

  const scores = summary.categoryScores;
  const isWordPress = cms?.type === "wordpress";

  const categoryArcs: CategoryArcProps[] = [
    {
      label: t("focus.labels.performance"),
      score: scores.performance,
      color: "var(--category-performance)",
      icon: Zap,
      targetId: "card-performance",
            onSelect: onSelectCategory ? () => onSelectCategory("performance") : undefined,
    },
    {
      label: t("focus.labels.security"),
      score: scores.security,
      color: "var(--category-security)",
      icon: Shield,
      targetId: "card-security",
            onSelect: onSelectCategory ? () => onSelectCategory("security") : undefined,
    },
    {
      label: t("focus.labels.seo"),
      score: scores.seo,
      color: "var(--category-seo)",
      icon: Search,
      targetId: "card-seo",
            onSelect: onSelectCategory ? () => onSelectCategory("seo") : undefined,
    },
    {
      label: t("focus.labels.accessibility"),
      score: scores.accessibility,
      color: "var(--category-accessibility)",
      icon: Accessibility,
      targetId: "card-accessibility",
            onSelect: onSelectCategory ? () => onSelectCategory("accessibility") : undefined,
    },
    ...(typeof scores.content === "number"
      ? [
          {
            label: t("focus.labels.content"),
            score: scores.content,
            color: "var(--category-content)",
            icon: FileText,
            targetId: "card-content",
            onSelect: onSelectCategory ? () => onSelectCategory("content") : undefined,
          },
        ]
      : []),
    ...(isWordPress && wordpressScore !== undefined
      ? [
          {
            label: t("focus.labels.wordpress"),
            score: wordpressScore,
            color: "var(--category-wordpress)",
            icon: WordPressIcon as ComponentType<{ className?: string; size?: number }>,
            targetId: "card-wordpress",
            onSelect: onSelectCategory ? () => onSelectCategory("wordpress") : undefined,
          },
        ]
      : []),
  ];

  return (
    <div
      style={{
        background: "var(--background-default)",
      }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* ── Page title (h1) ── */}
        <h1
          className="text-2xl font-bold tracking-tight"
          style={{ color: "var(--text-default)" }}
        >
          Site Cockpit for {domain}
        </h1>

        {/* ── Row 1: Site info + Overall arc ── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div
            className="lg:col-span-2 rounded-2xl border p-4"
            style={{
              background: "var(--header-bg)",
              borderColor: "var(--border-default)",
            }}
          >
            <div className="grid grid-cols-3 gap-4 items-center">
              <div className="col-span-1">
                {/* Screenshot with hover overlay */}
                <div
                  className="aspect-[4/3] overflow-hidden rounded-sm border relative group/screenshot"
                  style={{
                    borderColor: "var(--border-default)",
                    background: "var(--color-neutral-200)",
                  }}
                >
                  {!imageError ? (
                    <>
                      <img
                        src={screenshotUrl}
                        alt={`Screenshot for ${metaTitle || domain}`}
                        className="h-full w-full object-cover"
                        onError={() => {
                          if (shotAttempt < 2) setTimeout(() => setShotAttempt((n) => n + 1), 1500);
                          else setImageError(true);
                        }}
                      />
                      <div
                        className="absolute inset-0 bg-black/50 transition-opacity duration-[300ms] group-hover/screenshot:opacity-0"
                        aria-hidden="true"
                      />
                    </>
                  ) : (
                    <div className="h-full w-full flex items-center justify-center">
                      <Globe className="h-5 w-5" />
                    </div>
                  )}
                </div>
              </div>
              <div className="col-span-2 min-w-0">
                <h2
                  className="text-2xl font-semibold truncate"
                  style={{ color: "var(--text-default)" }}
                >
                  {domain}
                </h2>
                <div
                  className="text-sm mt-1 truncate flex items-center gap-2"
                  style={{ color: "var(--text-subtle)" }}
                >
                  {hasMetaTitle ? (
                    <span>{metaTitle}</span>
                  ) : (
                    <span
                      className="inline-flex h-2.5 w-2.5 rounded-full"
                      style={{ background: "var(--category-security)" }}
                    />
                  )}
                </div>
                {cms && (
                  <div
                    className="mt-2 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs border"
                    style={{
                      borderColor: "var(--border-default)",
                      color: "var(--text-subtle)",
                    }}
                  >
                    {CmsIcon ? (
                      <CmsIcon size={14} />
                    ) : (
                      <Globe className="h-3.5 w-3.5" />
                    )}
                    <span>{cms.name || cms.type}</span>
                    {cms.version && <span>v{cms.version}</span>}
                  </div>
                )}
                {connectedHref && (
                  <LocaleLink
                    href={connectedHref}
                    title={t("summary.connectionDetails")}
                    className="ml-2 mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs hover:opacity-80"
                    style={{ borderColor: "var(--border-default)", color: "var(--text-subtle)" }}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: "var(--color-success)" }} aria-hidden="true" />
                    {t("summary.connected")}
                  </LocaleLink>
                )}
              </div>
            </div>
          </div>

          {/* Overall score arc */}
          <div
            className="rounded-2xl border p-4"
            style={{
              background: "var(--header-bg)",
              borderColor: "var(--border-default)",
            }}
          >
            <div className="flex items-center gap-4">
              <div className="relative h-24 w-24">
                <svg className="h-24 w-24 -rotate-90" viewBox="0 0 100 100">
                  <circle
                    cx="50"
                    cy="50"
                    r="42"
                    stroke="var(--border-default)"
                    strokeWidth="10"
                    fill="none"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="42"
                    stroke="var(--color-primary-500)"
                    strokeWidth="10"
                    fill="none"
                    strokeLinecap="round"
                    strokeDasharray={`${(displayScore / 100) * 264} 264`}
                    style={{ transition: "stroke-dasharray 0.8s ease-out" }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <div
                    className="text-xl font-bold transition-opacity duration-500"
                    style={{ opacity: summary.overallScore === 0 || displayScore > 0 ? 1 : 0 }}
                  >
                    {summary.overallScore}
                  </div>
                  <div className="text-[10px]">{summary.grade}</div>
                </div>
              </div>
              {showCounts && (
              <div className="grid grid-cols-1 gap-2 text-sm">
                {/* With a scan, every count comes from that one scan; its own passed count, or none. */}
                {(scanCounts ? scanCounts.passed !== undefined : true) && (
                  <div className="flex items-center gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500" />
                    {t("summary.passed")}: {scanCounts?.passed ?? summary.passed}
                  </div>
                )}
                {scanCounts ? (
                  <>
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-yellow-500" />
                      {t("summary.issuesFound")}: {scanCounts.issues}
                    </div>
                    {scanCounts.fixable > 0 && (
                      <div className="flex items-center gap-2">
                        <Wrench className="h-4 w-4 text-sky-400" />
                        {t("summary.autoFixable")}: {scanCounts.fixable}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-yellow-500" />
                      {t("summary.warnings")}: {summary.warnings}
                    </div>
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="h-4 w-4 text-red-500" />
                      {t("summary.criticalIssues")}: {summary.criticalIssues}
                    </div>
                  </>
                )}
              </div>
              )}
            </div>
          </div>
        </div>

        {/* ── Row 2: Category score arcs ── */}
        {!hideCategoryScores && (
        <div
          className="rounded-2xl border p-5"
          style={{
            background: "var(--header-bg)",
            borderColor: "var(--border-default)",
          }}
        >
          <div
            className="text-[10px] font-semibold uppercase tracking-[0.15em] mb-4"
            style={{ color: "var(--text-subtle)" }}
          >
            {t("focus.scoresHeading")}
          </div>
          <div className="flex items-start justify-around gap-4 flex-wrap">
            {categoryArcs.map((arc) => (
              <CategoryArc key={arc.label} {...arc} />
            ))}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
