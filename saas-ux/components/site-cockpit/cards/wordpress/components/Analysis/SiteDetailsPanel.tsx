// components/site-cockpit/cards/wordpress/components/Analysis/SiteDetailsPanel.tsx
//
// One card for what used to be three: the live-data status, the WordPress
// version and the plugin counts. Reference information, shown after the
// things to act on.
"use client";

import { AlertTriangle, Package } from "lucide-react";
import { useTranslations } from "next-intl";
import type { WordPressRecommendation } from "@/types/site-cockpit";

interface Plugin {
  slug: string;
  name: string;
  version: string;
  latest: string;
  vulnerable: boolean;
  vulnerabilities?: Array<{ description: string }>;
}

interface SiteDetailsPanelProps {
  version: { current: string; latest: string; outdated: boolean; daysOld: number };
  recommendations: WordPressRecommendation[];
  plugins: { total: number; active: number; outdated: number; vulnerable: number; list: Plugin[] };
  /** True when the live pull failed and the last stored snapshot is shown. */
  savedSnapshot: boolean;
}

export function SiteDetailsPanel({ version, recommendations, plugins, savedSnapshot }: SiteDetailsPanelProps) {
  const t = useTranslations("SiteCockpit.wordpress");
  const vulnerablePlugins = plugins.list.filter((p) => p.vulnerable);
  const outdatedPlugins = plugins.list.filter((p) => !p.vulnerable && p.version !== p.latest);

  return (
    <section
      className="rounded-xl border p-4"
      style={{ borderColor: "var(--border-default)", background: "var(--header-bg)" }}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h5 className="flex items-center gap-2 text-sm font-semibold text-white">
          <Package className="h-4 w-4" style={{ color: "var(--category-wordpress)" }} />
          {t("details.title")}
        </h5>
        <span
          className="text-[11px] font-semibold uppercase tracking-[0.14em]"
          style={{ color: savedSnapshot ? "var(--color-warning)" : "var(--category-wordpress)" }}
          title={savedSnapshot ? t("telemetry.savedDetail") : t("telemetry.liveDetail")}
        >
          {savedSnapshot ? t("telemetry.savedLabel") : t("telemetry.liveLabel")}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border p-3" style={{ borderColor: "var(--border-default)" }}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("version.title")}</div>
              <div className="mt-1 text-xl font-bold text-white">{version.current}</div>
              <div className="mt-1 text-xs" style={{ color: "var(--text-subtle)" }}>
                {t("version.latestValue", { version: version.latest })}
              </div>
            </div>
            <span
              className="rounded-full border px-2.5 py-1 text-xs font-semibold"
              style={{
                color: version.outdated ? "#f59e0b" : "#10b981",
                borderColor: version.outdated
                  ? "oklch(from var(--color-warning) l c h / 0.4)"
                  : "oklch(from var(--color-success) l c h / 0.4)",
                background: version.outdated
                  ? "oklch(from var(--color-warning) l c h / 0.15)"
                  : "oklch(from var(--color-success) l c h / 0.15)",
              }}
            >
              {version.outdated ? t("version.updateAvailable") : t("version.upToDate")}
            </span>
          </div>
        </div>

        <div className="rounded-lg border p-3" style={{ borderColor: "var(--border-default)" }}>
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("plugins.title")}</div>
            <div className="text-xs" style={{ color: "var(--text-subtle)" }}>
              {t("plugins.activeOf", { active: plugins.active, total: plugins.total })}
            </div>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <StatBadge label={t("plugins.outdated")} value={plugins.outdated} />
            <StatBadge label={t("plugins.vulnerable")} value={plugins.vulnerable} />
            <StatBadge label={t("plugins.healthy")} value={Math.max(plugins.total - plugins.outdated, 0)} />
          </div>
        </div>
      </div>

      {version.outdated && (
        <div
          className="mt-3 flex items-start gap-2 rounded-lg border p-3 text-xs"
          style={{
            borderColor: "oklch(from var(--color-warning) l c h / 0.35)",
            background: "oklch(from var(--color-warning) l c h / 0.1)",
            color: "#fde68a",
          }}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>{t("version.behind", { days: version.daysOld, count: recommendations.length })}</div>
        </div>
      )}

      {vulnerablePlugins.length > 0 && (
        <div className="mt-3 space-y-2">
          {vulnerablePlugins.map((plugin) => (
            <div
              key={plugin.slug}
              className="rounded-lg border p-3"
              style={{
                borderColor: "oklch(from var(--color-danger) l c h / 0.35)",
                background: "oklch(from var(--color-danger) l c h / 0.1)",
              }}
            >
              <div className="text-sm font-semibold text-white">{plugin.name}</div>
              <div className="mt-1 text-xs" style={{ color: "#fecaca" }}>
                {plugin.version} → {plugin.latest}
              </div>
              {plugin.vulnerabilities?.[0] && (
                <div className="mt-1 text-xs" style={{ color: "#fda4af" }}>
                  {plugin.vulnerabilities[0].description}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {outdatedPlugins.length > 0 && (
        <div
          className="mt-3 rounded-lg border p-3 text-xs"
          style={{
            borderColor: "oklch(from var(--color-warning) l c h / 0.35)",
            background: "oklch(from var(--color-warning) l c h / 0.1)",
            color: "#fde68a",
          }}
        >
          {t("plugins.needsUpdate", { count: outdatedPlugins.length })}
        </div>
      )}
    </section>
  );
}

function StatBadge({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border px-2 py-1.5" style={{ borderColor: "var(--border-default)" }}>
      <div className="text-[10px]" style={{ color: "var(--text-subtle)" }}>{label}</div>
      <div className="text-sm font-semibold text-white">{value}</div>
    </div>
  );
}
