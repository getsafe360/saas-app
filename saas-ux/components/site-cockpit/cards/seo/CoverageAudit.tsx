"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { HOME_TEMPLATE, OTHER_TEMPLATE, type TemplateIssueRate, type TemplateSummary } from "@/lib/engine/seo/coverage";

interface CoverageData {
  sitemapUrls: number;
  full: boolean;
  templates: TemplateSummary[];
}

const ERRORS = new Set(["NO_CRAWL", "RATE_LIMITED", "LIMIT_REACHED", "CRAWL_FAILED"]);
const KINDS: Record<string, string> = { "/": "home", "/*": "topLevel", "/{year}/*": "dated", "/?*": "plainLinks", [OTHER_TEMPLATE]: "other" };

/**
 * How much of a large site the checks have actually looked at: the kinds of page the
 * sitemap lists, how many of each were checked, what the checked ones showed, and a
 * button to check more of one kind. Estimates are labelled as such.
 */
export function CoverageAudit({ siteId }: { siteId: string }) {
  const t = useTranslations("SiteCockpit.coverage");
  const [data, setData] = useState<CoverageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (code: unknown) => setError(typeof code === "string" && ERRORS.has(code) ? code : "GENERIC");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/sites/${siteId}/seo-geo/coverage`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (response.ok && body?.coverage) setData(body.coverage as CoverageData);
      else if (body?.error !== "NO_CRAWL") fail(body?.error);
    } catch {
      fail("GENERIC");
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  const more = async (template: string) => {
    setBusy(template);
    setError(null);
    try {
      const response = await fetch(`/api/sites/${siteId}/seo-geo/coverage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.coverage) return fail(body?.error);
      setData(body.coverage as CoverageData);
    } catch {
      fail("GENERIC");
    } finally {
      setBusy(null);
    }
  };

  // Nothing to show before the first scan, or when the site has no sitemap to size.
  if (loading || !data || data.templates.length === 0 || data.sitemapUrls === 0) return null;

  const label = (id: string) => (KINDS[id] ? t(`kinds.${KINDS[id]}`) : id);
  const checkedTotal = data.templates.reduce((n, row) => n + row.checked, 0);
  const problem = (row: TemplateSummary, rate: TemplateIssueRate, key: string) => {
    if (row.checked === 0) return null;
    if (rate.found === 0) return null;
    return (
      <li key={key}>
        {t(`problems.${key}`)}: {rate.found}/{row.checked}
        {rate.estimate !== null && <span style={{ color: "var(--text-subtle)" }}> · {t("estimate", { count: rate.estimate })}</span>}
      </li>
    );
  };

  return (
    <section className="gs-card rounded-lg border p-4 space-y-4" style={{ borderColor: "var(--border-default)" }} aria-labelledby="coverage-title">
      <header>
        <h2 id="coverage-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
          {t("summary", { checked: checkedTotal, total: data.sitemapUrls })}
        </p>
      </header>

      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}

      <ul className="space-y-3">
        {data.templates.map((row) => {
          const items = [
            problem(row, row.missingTitle, "missingTitle"),
            problem(row, row.missingDescription, "missingDescription"),
            problem(row, row.notOneH1, "notOneH1"),
            problem(row, row.noStructuredData, "noStructuredData"),
          ].filter(Boolean);
          const canCheckMore = row.id !== HOME_TEMPLATE && row.id !== OTHER_TEMPLATE && row.checked < row.urls && !data.full;
          return (
            <li key={row.id} className="rounded-md border p-3 space-y-1" style={{ borderColor: "var(--border-default)" }}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>
                  {label(row.id)} <span className="text-xs font-normal" style={{ color: "var(--text-subtle)" }}>· {t("pages", { count: row.urls })}</span>
                </p>
                <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("checked", { checked: row.checked, total: row.urls })}</p>
              </div>
              {row.checked > 0 && items.length === 0 && <p className="text-xs text-emerald-400">{t("clean")}</p>}
              {items.length > 0 && <ul className="list-disc pl-5 text-xs" style={{ color: "var(--text-primary)" }}>{items}</ul>}
              {canCheckMore && (
                <button
                  type="button"
                  onClick={() => void more(row.id)}
                  disabled={busy !== null}
                  className="mt-1 inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                  style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                >
                  {busy === row.id && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                  {busy === row.id ? t("checking") : t("checkMore")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {data.full && <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("full")}</p>}
    </section>
  );
}
