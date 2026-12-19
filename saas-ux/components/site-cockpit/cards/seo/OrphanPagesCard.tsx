"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Orphan } from "@/lib/seo/orphan-pages";

type Result =
  | { kind: "done"; checked: number; orphans: Orphan[] }
  | { kind: "tooLarge"; total: number; max: number }
  | { kind: "incomplete"; checked: number; total: number };

const ERRORS = new Set(["RATE_LIMITED", "SITE_UNREACHABLE", "NO_SITEMAP"]);

/**
 * Pages the sitemap lists that no other page links to, with pages that could link to each.
 * Read-only: adding a link means editing a page, which stays with the owner.
 */
export function OrphanPagesCard({ siteId }: { siteId: string }) {
  const t = useTranslations("SiteCockpit.orphanPages");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/sites/${siteId}/seo-geo/orphan-pages`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) {
        setError(typeof body?.error === "string" && ERRORS.has(body.error) ? body.error : "GENERIC");
        return;
      }
      if (body.tooLarge) setResult({ kind: "tooLarge", total: body.total, max: body.max });
      else if (body.incomplete) setResult({ kind: "incomplete", checked: body.checked, total: body.total });
      else setResult({ kind: "done", checked: body.checked, orphans: body.orphans ?? [] });
    } catch {
      setError("GENERIC");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="gs-card rounded-lg border p-4 space-y-4" style={{ borderColor: "var(--border-default)" }} aria-labelledby="orphan-pages-title">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="orphan-pages-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
          style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
        >
          {busy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
          {busy ? t("checking") : result ? t("checkAgain") : t("check")}
        </button>
      </header>

      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}

      {result?.kind === "tooLarge" && <p className="text-xs text-amber-400">{t("tooLarge", { total: result.total, max: result.max })}</p>}
      {result?.kind === "incomplete" && <p className="text-xs text-amber-400">{t("incomplete", { checked: result.checked, total: result.total })}</p>}

      {result?.kind === "done" && (
        <div className="space-y-3">
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("summary", { checked: result.checked })}</p>
          {result.orphans.length === 0 && <p className="text-sm text-emerald-400">{t("clean")}</p>}
          {result.orphans.map((orphan) => (
            <div key={orphan.path} className="space-y-1 rounded-md border p-3" style={{ borderColor: "var(--border-default)" }}>
              <p className="text-sm" style={{ color: "var(--text-primary)" }}>
                {orphan.title || orphan.path} <span className="text-xs" style={{ color: "var(--text-subtle)" }}>{orphan.path}</span>
              </p>
              {orphan.suggestions.length > 0 ? (
                <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
                  {t("linkFrom", { pages: orphan.suggestions.map((s) => `${s.title} (${s.path})`).join(", ") })}
                </p>
              ) : (
                <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("noSuggestion")}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
