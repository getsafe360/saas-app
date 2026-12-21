// components/site-cockpit/cards/SEOCard.tsx
import { CockpitCard } from "./CockpitCard";
import { CheckCircle, ChevronRight, Sparkles, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/navigation";
import type { SEOData } from "@/types/site-cockpit";

interface SEOCardProps {
  data: SEOData;
  stats?: {
    passed: number;
    warnings: number;
    criticalIssues: number;
    topIssues?: string[];
  };
  onOptimize?: () => void;
  advisory?: boolean;
  onUnlock?: () => void;
  /** True while the SEO-GEO analysis drawer is open / streaming */
  optimizing?: boolean;
  /** The SEO & AI search page: measured GEO checks, AI visibility tracking, the AI audit. */
  analysisHref?: string;
}

export function SEOCard({ data, stats, onOptimize, optimizing, advisory, onUnlock, analysisHref }: SEOCardProps) {
  const t = useTranslations("SiteCockpit.seoCard");
  const tc = useTranslations("SiteCockpit.cardText");
  const title = data.meta?.title;
  const description = data.meta?.description;

  return (
    <CockpitCard
      id="seo"
      category="seo"
      title="SEO GEO"
      score={data.score}
      grade={data.grade}
      stats={stats}
      onOptimize={onOptimize}
      optimizing={optimizing}
      advisory={advisory}
      onUnlock={onUnlock}
    >
      <div className="space-y-4">
        {title && (
          <div>
            <h4 className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tc("titleTag")}
            </h4>
            <p className="text-sm text-slate-600 dark:text-slate-400 line-clamp-2">
              {title}
            </p>
          </div>
        )}

        {description && (
          <div>
            <h4 className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tc("metaDescription")}
            </h4>
            <p className="text-sm text-slate-600 dark:text-slate-400 line-clamp-2">
              {description}
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 text-sm">
          {data.content.wordCount > 0 && (
            <div className="rounded-lg border border-slate-700/40 p-2">
              <div className="text-slate-400">{tc("wordCount")}</div>
              <div className="font-medium">{data.content.wordCount}</div>
            </div>
          )}
          <div className="rounded-lg border border-slate-700/40 p-2">
            <div className="text-slate-400">{tc("missingAlt")}</div>
            <div className="font-medium">{data.images.missingAlt}</div>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-600 dark:text-slate-400">
              {tc("canonical")}
            </span>
            {data.meta.hasCanonical ? (
              <CheckCircle className="h-4 w-4 text-green-500" />
            ) : (
              <XCircle className="h-4 w-4 text-red-500" />
            )}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-600 dark:text-slate-400">
              {tc("structuredData")}
            </span>
            {data.structuredData.present ? (
              <CheckCircle className="h-4 w-4 text-green-500" />
            ) : (
              <XCircle className="h-4 w-4 text-red-500" />
            )}
          </div>
        </div>

        {analysisHref && (
          <Link
            href={analysisHref}
            className="group flex items-center gap-3 rounded-lg border border-slate-700/40 p-3 transition-colors hover:border-[var(--category-seo)]"
          >
            <Sparkles className="h-4 w-4 flex-shrink-0" style={{ color: "var(--category-seo)" }} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">{t("aiSearchLink")}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">{t("aiSearchHint")}</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}
      </div>
    </CockpitCard>
  );
}
