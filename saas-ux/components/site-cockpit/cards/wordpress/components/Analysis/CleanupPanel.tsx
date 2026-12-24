// components/site-cockpit/cards/wordpress/components/Analysis/CleanupPanel.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock, Loader2, Trash2, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import type { CleanupCandidates } from "@/lib/wordpress/cleanup";

type Outcome = "removed" | "pending" | "failed";

interface Props {
  siteId: string;
  /** Called after something was removed, so scores and findings can be refreshed. */
  onRemoved?: () => void;
}

/**
 * Plugins and themes that are installed but unused, with a yes/no per item. Nothing is
 * ticked in advance; deleting cannot be undone, so it asks once more before it goes.
 */
export function CleanupPanel({ siteId, onRemoved }: Props) {
  const t = useTranslations("SiteCockpit.wordpress.cleanup");
  const [found, setFound] = useState<CleanupCandidates | null>(null);
  const [plugins, setPlugins] = useState<Set<string>>(new Set());
  const [themes, setThemes] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/sites/${encodeURIComponent(siteId)}/wordpress/cleanup`, { cache: "no-store" });
      const body = res.ok ? await res.json() : null;
      if (body?.ok) setFound({ plugins: body.plugins, themes: body.themes, fallbackTheme: body.fallbackTheme });
    } catch {
      // Not offered when the site cannot be asked; the rest of the page still works.
    }
  }, [siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  const count = plugins.size + themes.size;
  const toggle = (set: Set<string>, value: string, apply: (next: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    apply(next);
    setConfirming(false);
  };

  const remove = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/sites/${encodeURIComponent(siteId)}/wordpress/cleanup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plugins: [...plugins], themes: [...themes] }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setFailed(true);
        return;
      }
      const results: Array<{ status: string; pendingApproval?: boolean }> = body.results ?? [];
      const next: Outcome = results.some((r) => r.status === "applied")
        ? "removed"
        : results.some((r) => r.pendingApproval)
          ? "pending"
          : "failed";
      setOutcome(next);
      setConfirming(false);
      setPlugins(new Set());
      setThemes(new Set());
      if (next === "removed") {
        await load();
        onRemoved?.();
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  if (!found || (found.plugins.length === 0 && found.themes.length === 0 && !outcome)) return null;

  const row = (key: string, label: string, detail: string | null, checked: boolean, onToggle: () => void) => (
    <label key={key} className="flex cursor-pointer items-start gap-2 rounded-lg border p-3" style={{ borderColor: "var(--border-default)" }}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 cursor-pointer" checked={checked} disabled={busy} onChange={onToggle} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-white">{label}</span>
        {detail && (
          <span className="mt-0.5 block text-xs text-amber-300">{detail}</span>
        )}
      </span>
    </label>
  );

  return (
    <section className="rounded-xl border p-4" style={{ borderColor: "var(--border-default)", background: "var(--header-bg)" }}>
      <h5 className="flex items-center gap-2 text-sm font-semibold text-white">
        <Trash2 className="h-4 w-4" style={{ color: "var(--category-wordpress)" }} />
        {t("title")}
      </h5>
      <p className="mb-3 mt-1 text-xs" style={{ color: "var(--text-subtle)" }}>{t("intro")}</p>

      {found.plugins.length > 0 && (
        <div className="mb-3">
          <h6 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white">{t("pluginsTitle")}</h6>
          <div className="space-y-2">
            {found.plugins.map((p) =>
              row(
                p.file,
                `${p.name}${p.version ? ` ${p.version}` : ""}`,
                p.duplicateOf ? t("sameJob", { kind: t(`kinds.${p.duplicateOf}`) }) : null,
                plugins.has(p.file),
                () => toggle(plugins, p.file, setPlugins),
              ),
            )}
          </div>
        </div>
      )}

      {found.themes.length > 0 && (
        <div className="mb-3">
          <h6 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white">{t("themesTitle")}</h6>
          <div className="space-y-2">
            {found.themes.map((th) =>
              row(th.slug, `${th.name}${th.version ? ` ${th.version}` : ""}`, null, themes.has(th.slug), () => toggle(themes, th.slug, setThemes)),
            )}
          </div>
          {found.fallbackTheme && (
            <p className="mt-2 text-xs" style={{ color: "var(--text-subtle)" }}>{t("fallbackNote", { theme: found.fallbackTheme })}</p>
          )}
        </div>
      )}

      {confirming && (
        <div role="alertdialog" className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
          <div className="text-sm font-semibold text-amber-200">{t("confirmTitle", { count })}</div>
          <p className="mt-1 text-xs text-gray-300">{t("confirmBody")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" autoFocus disabled={busy} onClick={() => setConfirming(false)} className="cursor-pointer rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800">
              {t("cancel")}
            </button>
            <button type="button" disabled={busy} onClick={remove} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-red-500/50 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/10">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              {busy ? t("removing") : t("confirmYes")}
            </button>
          </div>
        </div>
      )}

      <div aria-live="polite" className="flex flex-wrap items-center gap-2">
        {outcome === "removed" && (
          <span className="mr-auto flex items-center gap-1.5 text-xs text-emerald-300"><CheckCircle2 className="h-4 w-4" />{t("removed")}</span>
        )}
        {outcome === "pending" && (
          <span className="mr-auto flex items-center gap-1.5 text-xs text-amber-300"><Clock className="h-4 w-4" />{t("pending")}</span>
        )}
        {outcome === "failed" && (
          <span className="mr-auto flex items-center gap-1.5 text-xs text-red-300"><XCircle className="h-4 w-4" />{t("failed")}</span>
        )}
        {failed && (
          <span role="alert" className="mr-auto flex items-center gap-1.5 text-xs text-red-300"><XCircle className="h-4 w-4" />{t("error")}</span>
        )}
        {!confirming && count > 0 && (
          <button type="button" onClick={() => { setOutcome(null); setConfirming(true); }} className="gs-btn gs-btn-wp ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold">
            <Trash2 className="h-3 w-3" />
            {t("remove", { count })}
          </button>
        )}
      </div>
    </section>
  );
}
