"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Sparkles, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { DESCRIPTION_MAX, TITLE_MAX, type MetaReason, type PageKind } from "@/lib/seo/meta-draft";

interface DraftItem {
  path: string;
  kind: PageKind;
  reasons: MetaReason[];
  current: { title: string; description: string };
  draft: { title: string; description: string } | null;
  problem: string | null;
}

interface Row extends DraftItem {
  title: string;
  description: string;
  selected: boolean;
  result?: { applied: boolean; message: string };
}

const ERRORS = new Set(["RATE_LIMITED", "AI_UNAVAILABLE", "NO_CRAWL", "DRAFT_FAILED", "WORDPRESS_NOT_CONNECTED", "CONNECTOR_FAILED"]);

/**
 * Drafts titles and meta descriptions for the sampled pages that need them, one
 * page type at a time. Nothing reaches the site until the person has read the
 * text, edited it if they like, and chosen which pages to apply.
 */
export function MetaDrafts({ siteId, canApply }: { siteId: string; canApply: boolean }) {
  const t = useTranslations("SiteCockpit.metaDrafts");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [meta, setMeta] = useState<{ chunk: number; chunks: number; total: number; kind?: PageKind } | null>(null);
  const [busy, setBusy] = useState<"drafting" | "applying" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (code: unknown) => setError(typeof code === "string" && ERRORS.has(code) ? code : "GENERIC");

  const draft = async (chunk: number) => {
    setBusy("drafting");
    setError(null);
    try {
      const response = await fetch(`/api/sites/${siteId}/seo-geo/meta-drafts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunk }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) return fail(body?.error);
      setMeta({ chunk: body.chunk, chunks: body.chunks, total: body.total, kind: body.kind });
      setRows(
        (body.items as DraftItem[]).map((item) => ({
          ...item,
          title: item.draft?.title ?? "",
          description: item.draft?.description ?? "",
          selected: Boolean(item.draft),
        })),
      );
    } catch {
      fail("GENERIC");
    } finally {
      setBusy(null);
    }
  };

  const update = (path: string, patch: Partial<Row>) =>
    setRows((current) => current?.map((row) => (row.path === path ? { ...row, ...patch } : row)) ?? null);

  const valid = (row: Row) =>
    row.title.trim().length > 0 && row.title.trim().length <= TITLE_MAX + 20 &&
    row.description.trim().length > 0 && row.description.trim().length <= DESCRIPTION_MAX + 40;
  const chosen = (rows ?? []).filter((row) => row.selected && valid(row) && !row.result?.applied);

  const apply = async () => {
    setBusy("applying");
    setError(null);
    try {
      const response = await fetch(`/api/sites/${siteId}/seo-geo/meta-apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: chosen.map(({ path, title, description }) => ({ path, title: title.trim(), description: description.trim() })) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) return fail(body?.error);
      const byPath = new Map((body.results as { path: string; applied: boolean; message: string }[]).map((r) => [r.path, r]));
      setRows((current) => current?.map((row) => (byPath.has(row.path) ? { ...row, result: byPath.get(row.path) } : row)) ?? null);
    } catch {
      fail("GENERIC");
    } finally {
      setBusy(null);
    }
  };

  const appliedCount = (rows ?? []).filter((row) => row.result?.applied).length;
  const more = meta ? meta.chunk + 1 < meta.chunks : false;

  return (
    <section className="gs-card rounded-lg border p-4 space-y-4" style={{ borderColor: "var(--border-default)" }} aria-labelledby="meta-drafts-title">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 id="meta-drafts-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
        </div>
        {!rows && (
          <button
            type="button"
            onClick={() => void draft(0)}
            disabled={busy !== null}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
          >
            {busy === "drafting" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
            {busy === "drafting" ? t("drafting") : t("start")}
          </button>
        )}
      </header>

      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}

      {rows && rows.length === 0 && <p className="text-sm" style={{ color: "var(--text-subtle)" }}>{t("none")}</p>}

      {rows && rows.length > 0 && meta && (
        <>
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
            {t("group", { n: meta.chunk + 1, total: meta.chunks, kind: t(`kinds.${meta.kind ?? "page"}`) })} · {t("review")}
          </p>
          <ul className="space-y-3">
            {rows.map((row) => (
              <li key={row.path} className="rounded-md border p-3 space-y-2" style={{ borderColor: "var(--border-default)" }}>
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={row.selected}
                    disabled={!row.draft && !row.title}
                    onChange={(e) => update(row.path, { selected: e.target.checked })}
                    aria-label={t("select", { path: row.path })}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" style={{ color: "var(--text-primary)" }}>{row.path}</p>
                    <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{row.reasons.map((r) => t(`reasons.${r}`)).join(" · ")}</p>
                  </div>
                  {row.result &&
                    (row.result.applied ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-label={t("done")} />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-red-400" aria-label={t("notDone")} />
                    ))}
                </div>
                {!row.draft && <p className="text-xs text-amber-400">{t("noDraft")}</p>}
                {row.result && !row.result.applied && <p className="text-xs text-red-400">{row.result.message}</p>}
                <label className="block text-xs" style={{ color: "var(--text-subtle)" }}>
                  {t("titleLabel")} <span aria-hidden>({row.title.length}/{TITLE_MAX})</span>
                  <input
                    className="mt-1 w-full rounded-md border bg-transparent px-2 py-1 text-sm"
                    style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                    value={row.title}
                    maxLength={TITLE_MAX + 20}
                    onChange={(e) => update(row.path, { title: e.target.value, result: undefined })}
                  />
                </label>
                <label className="block text-xs" style={{ color: "var(--text-subtle)" }}>
                  {t("descriptionLabel")} <span aria-hidden>({row.description.length}/{DESCRIPTION_MAX})</span>
                  <textarea
                    className="mt-1 w-full rounded-md border bg-transparent px-2 py-1 text-sm"
                    style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                    rows={2}
                    value={row.description}
                    maxLength={DESCRIPTION_MAX + 40}
                    onChange={(e) => update(row.path, { description: e.target.value, result: undefined })}
                  />
                </label>
                {(row.current.title || row.current.description) && (
                  <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
                    {t("current")}: {row.current.title || "–"}{row.current.description ? ` — ${row.current.description}` : ""}
                  </p>
                )}
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-3">
            {canApply ? (
              <button
                type="button"
                onClick={() => void apply()}
                disabled={busy !== null || chosen.length === 0}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {busy === "applying" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                {busy === "applying" ? t("applying") : t("apply", { count: chosen.length })}
              </button>
            ) : (
              <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("notConnected")}</p>
            )}
            {more && (
              <button
                type="button"
                onClick={() => void draft(meta.chunk + 1)}
                disabled={busy !== null}
                className="rounded-md border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
              >
                {busy === "drafting" ? t("drafting") : t("next")}
              </button>
            )}
            {appliedCount > 0 && <p className="text-xs text-emerald-400">{t("appliedCount", { count: appliedCount })} {t("undoHint")}</p>}
          </div>
        </>
      )}
    </section>
  );
}
