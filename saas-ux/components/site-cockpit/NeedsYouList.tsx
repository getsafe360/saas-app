// components/site-cockpit/NeedsYouList.tsx
"use client";

import { useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import type { StoredScan } from "@/lib/cockpit/stored";
import { needsYouIssues, stepAfter, type NeedsYouIssue } from "@/lib/cockpit/needsYou";
import { CspPanel } from "./cards/wordpress/components/Analysis/CspPanel";

interface NeedsYouListProps {
  scan: StoredScan;
  /** Every issue is listed (a site we cannot fix for you); else only those without an automatic fix. */
  listAll?: boolean;
  onRescan: () => void;
  /** A connected WordPress site: the Content-Security-Policy step is the policy builder (test, watch, switch on). */
  cspSiteId?: string;
  /** Reports how many issues need the owner, so the card above can drop its own preview list. */
  onCount?: (count: number) => void;
}

const SEVERITY_DOT: Record<string, string> = { high: "#ef4444", medium: "#f59e0b", low: "#94a3b8" };

/**
 * The issues only the owner can fix, one step at a time: what it is, how to fix it, then check again.
 */
export function NeedsYouList({ scan, listAll = false, onRescan, cspSiteId, onCount }: NeedsYouListProps) {
  const t = useTranslations("SiteCockpit.needsYou");
  const tFindings = useTranslations("Findings");
  const [issues, setIssues] = useState<NeedsYouIssue[] | null>(null);
  const [step, setStep] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setIssues(null);
    setStep(0);
    (async () => {
      try {
        const res = await fetch(`/api/scan/result?id=${encodeURIComponent(scan.jobId)}`, { cache: "no-store" });
        const body = res.ok ? await res.json() : null;
        const all = body?.report?.issues;
        if (cancelled || !Array.isArray(all)) return;
        setIssues(needsYouIssues(all as NeedsYouIssue[], listAll));
      } catch {
        // No list is better than a broken one: the report page still has every issue.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [scan.jobId, listAll]);

  const count = issues?.length ?? 0;
  useEffect(() => {
    onCount?.(count);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  if (!issues || issues.length === 0) return null;

  const current = issues[Math.min(step, issues.length - 1)];
  const title = tFindings.has(`${current.id}.title`) ? tFindings(`${current.id}.title`) : current.title;
  const how = tFindings.has(`${current.id}.recommendation`)
    ? tFindings(`${current.id}.recommendation`)
    : current.suggestion || current.description || "";

  // For a connected site the CSP step is not advice: the builder tests a policy, watches it, then switches it on.
  const isCsp = current.id === "sec-csp" && !!cspSiteId;
  const cspIssue = cspSiteId ? issues.find((issue) => issue.id === "sec-csp") : undefined;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${title}\n${how}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the text is on screen to select.
    }
  };

  const small =
    "inline-flex cursor-pointer items-center gap-1 text-xs underline underline-offset-2 hover:opacity-80 disabled:cursor-default disabled:opacity-40 disabled:no-underline";

  return (
    <div className="border-t pt-4" style={{ borderColor: "var(--border-default)" }}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-[0.15em]" style={{ color: "var(--text-subtle)" }}>
          {t("title")}
        </h3>
        <div className="flex items-center gap-2 text-xs tabular-nums" style={{ color: "var(--text-subtle)" }}>
          <button
            type="button"
            className={small}
            onClick={() => setStep((s) => stepAfter(s, -1, issues.length))}
            disabled={step === 0}
            aria-label={t("back")}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span>{t("step", { current: step + 1, total: issues.length })}</span>
          <button
            type="button"
            className={small}
            onClick={() => setStep((s) => stepAfter(s, 1, issues.length))}
            disabled={step >= issues.length - 1}
            aria-label={t("next")}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* The builder stays mounted while other steps are open, so a built policy or a running test is not lost. */}
      {cspIssue && cspSiteId && (
        <div className={isCsp ? "mt-3 space-y-3" : "hidden"}>
          <div className="flex items-start gap-2">
            <span
              className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
              style={{ background: SEVERITY_DOT[cspIssue.severity] }}
              title={t(`severity.${cspIssue.severity}`)}
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold" style={{ color: "var(--text-default)" }}>
                {tFindings.has("sec-csp.title") ? tFindings("sec-csp.title") : cspIssue.title}
              </div>
              <p className="mt-1 text-sm" style={{ color: "var(--text-subtle)" }}>
                {t("cspIntro")}
              </p>
            </div>
          </div>
          <CspPanel siteId={cspSiteId} />
        </div>
      )}
      {!isCsp && (
      <div className="mt-3 rounded-xl border p-4" style={{ borderColor: "var(--border-default)", background: "var(--header-bg)" }}>
        <div className="flex items-start gap-2">
          <span
            className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
            style={{ background: SEVERITY_DOT[current.severity] }}
            title={t(`severity.${current.severity}`)}
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold" style={{ color: "var(--text-default)" }}>
              {title}
            </div>
            {current.description && (
              <p className="mt-1 text-sm" style={{ color: "var(--text-subtle)" }}>
                {current.description}
              </p>
            )}
            {how && (
              <div className="mt-3">
                <div className="text-xs font-semibold" style={{ color: "var(--text-subtle)" }}>
                  {t("howToFix")}
                </div>
                <p className="mt-1 text-sm" style={{ color: "var(--text-default)" }}>
                  {how}
                </p>
              </div>
            )}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            onClick={onRescan}
            className="gs-btn gs-btn-primary inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-white"
          >
            {t("checkAgain")}
          </button>
          <button type="button" onClick={() => void copy()} className={small} style={{ color: "var(--text-subtle)" }}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? t("copied") : t("copy")}
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
