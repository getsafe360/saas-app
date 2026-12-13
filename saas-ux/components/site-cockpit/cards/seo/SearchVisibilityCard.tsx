"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

const ERRORS = new Set(["RATE_LIMITED", "WORDPRESS_NOT_CONNECTED", "CONNECTOR_UPDATE", "CONNECTOR_UNREACHABLE", "CONNECTOR_FAILED"]);

/**
 * WordPress is set to "Discourage search engines from indexing this site". Shown only
 * then. The change needs the owner's tick that the site is live; Undo hides it again.
 */
export function SearchVisibilityCard({ siteId, canApply }: { siteId: string; canApply: boolean }) {
  const t = useTranslations("SiteCockpit.searchVisibility");
  const [state, setState] = useState<{ hidden: boolean; canChange: boolean } | null>(null);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ robotsOpen: boolean | null } | null>(null);
  const api = `/api/sites/${siteId}/seo-geo/search-visibility`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(api, { cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (!cancelled && response.ok && body?.success) setState({ hidden: Boolean(body.hidden), canChange: Boolean(body.canChange) });
      } catch {
        /* the card stays hidden */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const show = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "show", confirm: true }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) return setError(typeof body?.error === "string" && ERRORS.has(body.error) ? body.error : "GENERIC");
      setDone({ robotsOpen: body.robotsOpen ?? null });
      setState({ hidden: false, canChange: true });
    } catch {
      setError("GENERIC");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <section className="gs-card rounded-lg border p-4 space-y-1" style={{ borderColor: "var(--border-default)" }} aria-live="polite">
        <p className="text-sm font-medium text-emerald-400">{t("done")}</p>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
          {done.robotsOpen === false ? t("cacheNote") : t("rescan")} {t("undoHint")}
        </p>
      </section>
    );
  }
  if (!state?.hidden) return null;

  return (
    <section className="gs-card rounded-lg border border-red-500/40 p-4 space-y-3" aria-labelledby="search-visibility-title">
      <header>
        <h2 id="search-visibility-title" className="text-base font-semibold text-red-400">{t("title")}</h2>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
      </header>
      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}
      {canApply && state.canChange ? (
        <>
          <label className="flex items-start gap-2 text-sm" style={{ color: "var(--text-primary)" }}>
            <input type="checkbox" className="mt-1" checked={live} onChange={(e) => setLive(e.target.checked)} />
            <span>{t("confirm")}</span>
          </label>
          <button
            type="button"
            onClick={() => void show()}
            disabled={busy || !live}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {busy ? t("applying") : t("apply")}
          </button>
        </>
      ) : (
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{canApply ? t("needUpdate") : t("notConnected")}</p>
      )}
    </section>
  );
}
