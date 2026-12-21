// components/site-cockpit/ScanProgress.tsx
"use client";

import { useEffect, useState } from "react";
import { CheckCircle, Circle, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  SCAN_STAGES,
  progressPercent,
  secondsLeft,
  stageStates,
  type ScanStage,
} from "@/lib/cockpit/scanProgress";

interface ScanProgressProps {
  domain: string;
  stage: ScanStage | null;
  startedAt: number;
}

/**
 * Shown while a site's first scan runs: a countdown, a progress bar and the scan's real
 * stages, each ticked off as the server reports it has moved on.
 */
export function ScanProgress({ domain, stage, startedAt }: ScanProgressProps) {
  const t = useTranslations("SiteCockpit.scanProgress");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  const elapsed = now - startedAt;
  const left = secondsLeft(elapsed);
  const percent = progressPercent(elapsed, stage);
  const states = stageStates(stage);

  return (
    <div className="min-h-screen px-4 py-10" style={{ background: "var(--background-default)" }}>
      <div
        className="mx-auto max-w-xl rounded-2xl border p-6 sm:p-8"
        style={{ background: "var(--header-bg)", borderColor: "var(--border-default)" }}
        aria-live="polite"
      >
        <h1 className="text-xl font-semibold sm:text-2xl" style={{ color: "var(--text-default)" }}>
          {t("title", { domain })}
        </h1>
        <p className="mt-1 text-sm" style={{ color: "var(--text-subtle)" }}>
          {t("subtitle")}
        </p>

        <div className="mt-6">
          <div
            className="h-2 w-full overflow-hidden rounded-full"
            style={{ background: "var(--border-default)" }}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div
              className="h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${percent}%`, background: "var(--color-primary-500)" }}
            />
          </div>
          <div className="mt-2 text-sm font-medium tabular-nums" style={{ color: "var(--color-primary-500)" }}>
            {left > 0 ? t("secondsLeft", { seconds: left }) : t("almostThere")}
          </div>
        </div>

        <ol className="mt-6 space-y-4">
          {SCAN_STAGES.map((id) => {
            const state = states[id];
            return (
              <li key={id} className="flex items-start gap-3" style={{ opacity: state === "waiting" ? 0.55 : 1 }}>
                <span className="mt-0.5 shrink-0">
                  {state === "done" ? (
                    <CheckCircle className="h-5 w-5" style={{ color: "var(--color-success)" }} />
                  ) : state === "active" ? (
                    <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" style={{ color: "var(--color-primary-500)" }} />
                  ) : (
                    <Circle className="h-5 w-5" style={{ color: "var(--text-subtle)" }} />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold" style={{ color: "var(--text-default)" }}>
                    {t(`stages.${id}.title`)}
                  </div>
                  <div className="text-xs" style={{ color: "var(--text-subtle)" }}>
                    {t(`stages.${id}.detail`)}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
