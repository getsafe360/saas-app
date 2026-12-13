"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

const ERRORS = new Set(["RATE_LIMITED", "WORDPRESS_NOT_CONNECTED", "CONNECTOR_UPDATE", "CONNECTOR_UNREACHABLE", "CONNECTOR_FAILED"]);

/**
 * Every file in the Media Library has its own thin page that search engines can index. Shown only
 * then, with the number of files. Switching it off needs the owner's tick that nothing relies on those
 * pages (a gallery may link to them); Undo switches them on again.
 */
export function AttachmentPagesCard({ siteId, canApply }: { siteId: string; canApply: boolean }) {
  const t = useTranslations("SiteCockpit.attachmentPages");
  const [state, setState] = useState<{ show: boolean; mediaCount: number; canChange: boolean } | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ off: boolean | null } | null>(null);
  const api = `/api/sites/${siteId}/seo-geo/attachment-pages`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(api, { cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (!cancelled && response.ok && body?.success) setState({ show: Boolean(body.show), mediaCount: Number(body.mediaCount) || 0, canChange: Boolean(body.canChange) });
      } catch {
        /* the card stays hidden */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const turnOff = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "turn_off", confirm: true }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) return setError(typeof body?.error === "string" && ERRORS.has(body.error) ? body.error : "GENERIC");
      setDone({ off: body.off ?? null });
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
          {done.off === false ? t("notConfirmed") : t("rescan")} {t("undoHint")}
        </p>
      </section>
    );
  }
  if (!state?.show) return null;

  return (
    <section className="gs-card rounded-lg border p-4 space-y-3" style={{ borderColor: "var(--border-default)" }} aria-labelledby="attachment-pages-title">
      <header>
        <h2 id="attachment-pages-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle", { count: state.mediaCount })}</p>
      </header>
      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}
      {canApply && state.canChange ? (
        <>
          <label className="flex items-start gap-2 text-sm" style={{ color: "var(--text-primary)" }}>
            <input type="checkbox" className="mt-1" checked={sure} onChange={(e) => setSure(e.target.checked)} />
            <span>{t("confirm")}</span>
          </label>
          <button
            type="button"
            onClick={() => void turnOff()}
            disabled={busy || !sure}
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
