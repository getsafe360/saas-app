"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

const ERRORS = new Set([
  "RATE_LIMITED",
  "WORDPRESS_NOT_CONNECTED",
  "CONNECTOR_UPDATE",
  "CONNECTOR_UNREACHABLE",
  "CONNECTOR_FAILED",
  "SOCIAL_TAGS_OFF",
  "NOTHING_TO_DO",
]);

interface State {
  show: boolean;
  canChange: boolean;
  socialTagsOn: boolean;
  count: number;
  pages: Array<{ id: number; title: string }>;
}

/**
 * Posts and pages without a featured image are shared with the site-wide card. After the owner confirms,
 * each gets its own 1200 x 630 card drawn from its title (up to ten per run). The featured image and the
 * page are never touched; Undo (Applied changes) removes the cards.
 */
export function PageCardsCard({ siteId, canApply }: { siteId: string; canApply: boolean }) {
  const t = useTranslations("SiteCockpit.pageCards");
  const [state, setState] = useState<State | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ created: number; failedBatches: number } | null>(null);
  const api = `/api/sites/${siteId}/seo-geo/page-cards`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(api, { cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (!cancelled && response.ok && body?.success) {
          setState({
            show: Boolean(body.show),
            canChange: Boolean(body.canChange),
            socialTagsOn: Boolean(body.socialTagsOn),
            count: Number(body.count) || 0,
            pages: Array.isArray(body.pages) ? body.pages : [],
          });
        }
      } catch {
        /* the card stays hidden */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", confirm: true }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) return setError(typeof body?.error === "string" && ERRORS.has(body.error) ? body.error : "GENERIC");
      setDone({ created: Number(body.created) || 0, failedBatches: Number(body.failedBatches) || 0 });
    } catch {
      setError("GENERIC");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <section className="gs-card rounded-lg border p-4 space-y-1" style={{ borderColor: "var(--border-default)" }} aria-live="polite">
        <p className="text-sm font-medium text-emerald-400">{t("done", { count: done.created })}</p>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
          {done.failedBatches > 0 ? `${t("someFailed")} ` : ""}
          {t("rescan")} {t("undoHint")}
        </p>
      </section>
    );
  }
  if (!state?.show || state.pages.length === 0) return null;

  const shown = state.pages.slice(0, 5);
  const ready = canApply && state.canChange && state.socialTagsOn;

  return (
    <section className="gs-card rounded-lg border p-4 space-y-3" style={{ borderColor: "var(--border-default)" }} aria-labelledby="page-cards-title">
      <header>
        <h2 id="page-cards-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
      </header>
      <div className="flex flex-col gap-3 sm:flex-row">
        {/* eslint-disable-next-line @next/next/no-img-element -- a card drawn on demand, shown as it will be shared */}
        <img
          src={`${api}?preview=${state.pages[0].id}`}
          alt={t("previewAlt", { title: state.pages[0].title })}
          width={1200}
          height={630}
          loading="lazy"
          className="w-full rounded-md border sm:w-64 sm:self-start"
          style={{ borderColor: "var(--border-default)", aspectRatio: "1200 / 630" }}
        />
        <ul className="space-y-1 text-sm" style={{ color: "var(--text-primary)" }}>
          {shown.map((page) => (
            <li key={page.id} className="truncate">{page.title}</li>
          ))}
          {state.pages.length > shown.length && (
            <li className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("more", { count: state.pages.length - shown.length })}</li>
          )}
        </ul>
      </div>
      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}
      {!state.socialTagsOn && <p className="text-xs text-amber-400">{t("needTags")}</p>}
      {ready ? (
        <>
          <label className="flex items-start gap-2 text-sm" style={{ color: "var(--text-primary)" }}>
            <input type="checkbox" className="mt-1" checked={sure} onChange={(e) => setSure(e.target.checked)} />
            <span>{t("confirm")}</span>
          </label>
          <button
            type="button"
            onClick={() => void create()}
            disabled={busy || !sure}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {busy ? t("applying") : t("apply", { count: state.pages.length })}
          </button>
        </>
      ) : (
        !state.canChange && <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{canApply ? t("needUpdate") : t("notConnected")}</p>
      )}
    </section>
  );
}
