// components/site-cockpit/cards/SecurityCard.tsx
"use client";

import { useTranslations } from "next-intl";
import { CockpitCard } from "../cards/CockpitCard";
import { CheckCircle, XCircle } from "lucide-react";
import type { SecurityData } from "@/types/site-cockpit";

interface SecurityCardProps {
  data: SecurityData;
  stats?: {
    passed: number;
    warnings: number;
    criticalIssues: number;
    topIssues?: string[];
  };
  onOptimize?: () => void;
  advisory?: boolean;
  onUnlock?: () => void;
  optimizing?: boolean;
}

export function SecurityCard({
  data,
  stats,
  onOptimize,
  optimizing,
  advisory,
  onUnlock,
}: SecurityCardProps) {
  const t = useTranslations("SiteCockpit.securityCard");
  const httpsEnabled = data.https?.enabled;
  const headerEntries = [
    ["csp", data.headers?.contentSecurityPolicy?.present],
    ["hsts", data.headers?.strictTransportSecurity?.present],
    ["frame", data.headers?.xFrameOptions?.present],
    ["mime", data.headers?.xContentTypeOptions?.present],
  ] as const;

  return (
    <CockpitCard
      id="security"
      category="security"
      title={t("title")}
      score={data.score}
      grade={data.grade}
      stats={stats}
      onOptimize={onOptimize}
      optimizing={optimizing}
      advisory={advisory}
      onUnlock={onUnlock}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-600 dark:text-slate-400">
            {t("https")}
          </span>
          {httpsEnabled ? (
            <CheckCircle className="h-4 w-4 text-green-500" />
          ) : (
            <XCircle className="h-4 w-4 text-red-500" />
          )}
        </div>

        {/* The top issues above already name the missing headers; list them again only when none are shown. */}
        {!stats?.topIssues?.length && (
        <div>
          <h4 className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
            {t("headers")}
          </h4>
          <div className="space-y-2">
            {headerEntries.map(([key, present]) => (
              <div key={key} className="flex items-start justify-between gap-3">
                <span className="min-w-0 text-sm text-slate-600 dark:text-slate-400">
                  <span className="block font-medium">{t(`${key}.name`)}</span>
                  <span className="block text-xs opacity-80">{t(`${key}.detail`)}</span>
                </span>
                {present ? (
                  <CheckCircle className="h-4 w-4 text-green-500" />
                ) : (
                  <XCircle className="h-4 w-4 text-red-500" />
                )}
              </div>
            ))}
          </div>
        </div>
        )}

        <div className="pt-3 border-t border-slate-200 dark:border-slate-700">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-600 dark:text-slate-400">
              {t("vulnerabilities")}
            </span>
            <span className="text-sm font-medium">
              {data.vulnerabilities?.total ?? 0}
            </span>
          </div>
        </div>
      </div>
    </CockpitCard>
  );
}
