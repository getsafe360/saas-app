"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFields, FaqItem, JsonldCandidate, JsonldKind } from "@/lib/seo/page-jsonld";

interface Draft {
  kind: JsonldKind;
  path: string;
  items: FaqItem[];
  keep: boolean[];
  fields: BusinessFields | null;
  jsonld: Record<string, unknown> | null;
  dropped: number;
}

const ERRORS = new Set(["NO_CRAWL", "RATE_LIMITED", "AI_UNAVAILABLE", "DRAFT_FAILED", "INVALID_PATH", "SITE_UNREACHABLE", "WORDPRESS_NOT_CONNECTED", "CONNECTOR_FAILED", "NOT_ON_PAGE"]);
const FIELD_KEYS = ["name", "streetAddress", "postalCode", "city", "region", "country", "telephone", "email"] as const;

/**
 * FAQ markup and local business details for single pages, read from what the page already
 * says. The person sees what was found, can edit it, and applies it; the server checks
 * every value against the page again before anything is written.
 */
export function PageJsonldCard({ siteId, canApply }: { siteId: string; canApply: boolean }) {
  const t = useTranslations("SiteCockpit.pageJsonld");
  const [candidates, setCandidates] = useState<JsonldCandidate[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [none, setNone] = useState<string | null>(null);

  const fail = (code: unknown) => setError(typeof code === "string" && ERRORS.has(code) ? code : "GENERIC");
  const api = `/api/sites/${siteId}/seo-geo/page-jsonld`;

  const load = useCallback(async () => {
    try {
      const response = await fetch(api, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (response.ok && Array.isArray(body?.candidates)) setCandidates(body.candidates as JsonldCandidate[]);
    } catch {
      /* the card stays hidden */
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async (payload: Record<string, unknown>) => {
    const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const body = await response.json().catch(() => ({}));
    return { ok: response.ok && body?.success, body };
  };

  const start = async (path: string, kind: JsonldKind) => {
    setBusy(`${kind}:${path}`);
    setError(null);
    setDone(null);
    setNone(null);
    setDraft(null);
    try {
      const { ok, body } = await post({ action: "draft", kind, path });
      if (!ok) return fail(body?.error);
      const items: FaqItem[] = body.items ?? [];
      if (!body.jsonld) return setNone(`${kind}:${path}`);
      setDraft({ kind, path, items, keep: items.map(() => true), fields: body.fields ?? null, jsonld: body.jsonld, dropped: body.dropped ?? 0 });
    } catch {
      fail("GENERIC");
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    if (!draft) return;
    setBusy("apply");
    setError(null);
    try {
      const payload =
        draft.kind === "FAQPage"
          ? { action: "apply", kind: draft.kind, path: draft.path, items: draft.items.filter((_, i) => draft.keep[i]) }
          : { action: "apply", kind: draft.kind, path: draft.path, fields: draft.fields };
      const { ok, body } = await post(payload);
      if (!ok) return fail(body?.error);
      if (!body.applied) return setError("CONNECTOR_FAILED");
      setDone(`${draft.kind}:${draft.path}`);
      setDraft(null);
    } catch {
      fail("GENERIC");
    } finally {
      setBusy(null);
    }
  };

  if (!candidates || candidates.length === 0) return null;
  const keptCount = draft ? draft.keep.filter(Boolean).length : 0;
  const canSubmit = draft && (draft.kind === "LocalBusiness" ? Boolean(draft.fields) : keptCount >= 2);

  return (
    <section className="gs-card rounded-lg border p-4 space-y-4" style={{ borderColor: "var(--border-default)" }} aria-labelledby="page-jsonld-title">
      <header>
        <h2 id="page-jsonld-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
      </header>

      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}
      {done && <p className="text-xs text-emerald-400">{t("applied")} {t("undoHint")}</p>}

      <ul className="space-y-2">
        {candidates.map((candidate) => (
          <li key={candidate.path} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2" style={{ borderColor: "var(--border-default)" }}>
            <span className="truncate text-sm" style={{ color: "var(--text-primary)" }}>{candidate.path}</span>
            <span className="flex gap-2">
              {candidate.kinds.map((kind) => {
                const key = `${kind}:${candidate.path}`;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => void start(candidate.path, kind)}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                    style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                  >
                    {busy === key && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                    {busy === key ? t("reading") : t(kind === "FAQPage" ? "readFaq" : "readBusiness")}
                  </button>
                );
              })}
            </span>
            {none?.endsWith(`:${candidate.path}`) && <p className="w-full text-xs text-amber-400">{t(none.startsWith("FAQPage") ? "noneFaq" : "noneBusiness")}</p>}
          </li>
        ))}
      </ul>

      {draft && (
        <div className="space-y-3 rounded-md border p-3" style={{ borderColor: "var(--border-default)" }}>
          <p className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>
            {t(draft.kind === "FAQPage" ? "reviewFaq" : "reviewBusiness", { path: draft.path })}
          </p>
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("reviewNote")}</p>

          {draft.kind === "FAQPage" &&
            draft.items.map((item, i) => (
              <div key={item.question} className="space-y-1">
                <label className="flex items-start gap-2 text-sm" style={{ color: "var(--text-primary)" }}>
                  <input type="checkbox" className="mt-1" checked={draft.keep[i]} onChange={(e) => setDraft({ ...draft, keep: draft.keep.map((k, j) => (j === i ? e.target.checked : k)) })} />
                  <span>{item.question}</span>
                </label>
                <textarea
                  className="w-full rounded-md border bg-transparent px-2 py-1 text-xs"
                  style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                  rows={2}
                  value={item.answer}
                  maxLength={600}
                  onChange={(e) => setDraft({ ...draft, items: draft.items.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)) })}
                />
              </div>
            ))}
          {draft.kind === "FAQPage" && keptCount < 2 && <p className="text-xs text-amber-400">{t("needTwo")}</p>}
          {draft.kind === "FAQPage" && draft.dropped > 0 && <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("dropped", { count: draft.dropped })}</p>}

          {draft.kind === "LocalBusiness" && draft.fields && (
            <div className="grid gap-2 sm:grid-cols-2">
              {FIELD_KEYS.map((key) => (
                <label key={key} className="block text-xs" style={{ color: "var(--text-subtle)" }}>
                  {t(`fields.${key}`)}
                  <input
                    className="mt-1 w-full rounded-md border bg-transparent px-2 py-1 text-sm"
                    style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                    value={draft.fields![key]}
                    maxLength={300}
                    onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields!, [key]: e.target.value } })}
                  />
                </label>
              ))}
              <label className="block text-xs sm:col-span-2" style={{ color: "var(--text-subtle)" }}>
                {t("fields.openingHours")}
                <textarea
                  className="mt-1 w-full rounded-md border bg-transparent px-2 py-1 text-sm"
                  style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                  rows={2}
                  value={draft.fields.openingHours.join("\n")}
                  onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields!, openingHours: e.target.value.split("\n").filter(Boolean).slice(0, 7) } })}
                />
              </label>
            </div>
          )}

          <details className="text-xs" style={{ color: "var(--text-subtle)" }}>
            <summary className="cursor-pointer">{t("preview")}</summary>
            <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-black/30 p-2 text-[11px]">{JSON.stringify(draft.jsonld, null, 2)}</pre>
          </details>

          <div className="flex items-center gap-3">
            {canApply ? (
              <button
                type="button"
                onClick={() => void apply()}
                disabled={busy !== null || !canSubmit}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {busy === "apply" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                {busy === "apply" ? t("applying") : t("apply")}
              </button>
            ) : (
              <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("notConnected")}</p>
            )}
            <button type="button" onClick={() => setDraft(null)} className="text-xs underline" style={{ color: "var(--text-subtle)" }}>{t("cancel")}</button>
          </div>
        </div>
      )}
    </section>
  );
}
