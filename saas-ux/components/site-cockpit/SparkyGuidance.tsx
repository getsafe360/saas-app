"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowRight, Sparkles } from "lucide-react";
import { Link } from "@/navigation";
import { Button } from "@/components/ui/button";
import { AGENT_NAME } from "@/lib/ai/constants";
import { nextWordPressAction, type WebsiteIntelligence } from "@/lib/cockpit/next-action";
import type { SiteScanState } from "@/lib/cockpit/useSiteScan";
import type { SiteCockpitResponse } from "@/types/site-cockpit";
import { checklistFindings } from "./cards/wordpress/utils/healthEngine";

function focusSection(id: string) {
  const section = document.getElementById(id);
  if (!section) return;
  for (let parent: HTMLElement | null = section; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: "start" });
}

function wordPressAdminUrl(siteUrl: string) {
  const url = new URL(siteUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  url.pathname = `${url.pathname.replace(/\/$/, "")}/wp-admin/admin.php`;
  url.search = "page=getsafe360";
  url.hash = "";
  return url.toString();
}

export function SparkyGuidance({ context, wordpress, scanState, onScan }: {
  context: WebsiteIntelligence;
  wordpress: SiteCockpitResponse["wordpress"];
  scanState: SiteScanState;
  onScan: () => void;
}) {
  const t = useTranslations("SiteCockpit.sparky");
  const format = useFormatter();
  const router = useRouter();
  const connected = context.site.connection === "connected";
  const findings = wordpress?.healthFindings ?? [];
  const live = connected && wordpress?.connection?.status === "connected";
  const action = nextWordPressAction(context, {
    scanPhase: scanState.phase,
    hasChecklist: connected && !!wordpress,
    hasCspPanel: findings.some((finding) => finding.id === "sec-csp"),
    hasLiveTelemetry: live,
    observedAt: wordpress?.connection?.lastSyncAt,
    findingIds: checklistFindings(findings).map(({ id }) => id),
    cleanupFindingIds: findings.filter(({ id, status }) =>
      (id === "wp-inactive-plugins" || id === "wp-unused-themes") && (status === "fail" || status === "warning"),
    ).map(({ id }) => id),
  });

  const observing = !!context.activeJob;
  useEffect(() => {
    if (!observing) return;
    const refresh = () => { if (!document.hidden) router.refresh(); };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [router, observing]);

  const scan = context.scan;
  const adminUrl = action.target === "wordpress-admin" ? wordPressAdminUrl(context.site.url) : null;
  const reportHref = scan
    ? `/dashboard/sites/${context.site.id}/analyze?job=${encodeURIComponent(scan.jobId)}`
    : null;
  const telemetryAt = new Date((live ? wordpress?.connection?.lastSyncAt : null) ?? context.wordpress?.observedAt ?? "");
  const siteSecurity = scan?.categoryScores?.security;
  const wordpressSecurity = (live ? wordpress?.categoryScores?.security : null) ?? context.wordpress?.securityScore;
  const dateFormat = { dateStyle: "medium", timeStyle: "short" } as const;
  const buttonContent = action.target && (
    <>{t(`actions.${action.id}.cta`)}<ArrowRight aria-hidden="true" className="h-4 w-4" /></>
  );
  const target = action.target;

  return (
    <section aria-labelledby="sparky-site" className="rounded-xl border border-[var(--border-default)] bg-[var(--card-bg)] p-5 shadow-sm sm:p-6">
      <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
        <Sparkles aria-hidden="true" className="h-5 w-5" />
        {t("guide", { agent: AGENT_NAME })}
      </div>
      <h1 id="sparky-site" className="mt-2 break-words text-2xl font-semibold">{context.site.name}</h1>

      <div className="mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div aria-live="polite">
          <h2 className="font-semibold">{t(`actions.${action.id}.title`)}</h2>
          <p className="mt-1 max-w-2xl text-sm text-[var(--text-subtle)]">
            {t(`actions.${action.id}.detail`, {
              approvals: context.pendingWordPressApprovals.length,
              findings: action.findingIds.length,
              issues: scan?.issueCount ?? 0,
              reports: context.csp?.reports ?? 0,
            })}
          </p>
        </div>
        {target === "wordpress-admin" && adminUrl ? (
          <Button asChild variant="agent" className="shrink-0">
            <a href={adminUrl} target="_blank" rel="noopener noreferrer">{buttonContent}</a>
          </Button>
        ) : target === "report" && reportHref ? (
          <Button asChild variant="agent" className="shrink-0"><Link href={reportHref}>{buttonContent}</Link></Button>
        ) : target && target !== "wordpress-admin" && target !== "report" ? (
          <Button type="button" variant="agent" className="shrink-0" onClick={target === "scan" ? onScan : () => focusSection(target)}>
            {buttonContent}
          </Button>
        ) : null}
      </div>

      <details className="mt-4 border-t border-[var(--border-default)] pt-3 text-sm">
        <summary className="cursor-pointer font-medium">{t("sources")}</summary>
        <p className="mt-2 text-[var(--text-subtle)]">{t("scope")}</p>
        <ul className="mt-2 space-y-1 text-[var(--text-subtle)]">
          {typeof siteSecurity === "number" && <li>{t("siteSecurity", { score: siteSecurity })}</li>}
          {connected && typeof wordpressSecurity === "number" && <li>{t("wordpressSecurity", { score: wordpressSecurity })}</li>}
          {connected && Number.isFinite(telemetryAt.getTime()) && (
            <li>{t("telemetryAt", { date: format.dateTime(telemetryAt, dateFormat) })}</li>
          )}
          {scan && Number.isFinite(Date.parse(scan.at)) && (
            <li>{t("scanAt", { date: format.dateTime(new Date(scan.at), dateFormat), fixes: scan.fixableCount })}</li>
          )}
        </ul>
      </details>
    </section>
  );
}
