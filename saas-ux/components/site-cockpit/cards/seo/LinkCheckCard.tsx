"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { LinkProblem, LinkSummary, TargetOption } from "@/lib/seo/link-check";

interface Scan {
  pages: string[];
  summary: LinkSummary;
  suggestions: Record<string, TargetOption[]>;
}

const ERRORS = new Set(["NO_CRAWL", "RATE_LIMITED", "SITE_UNREACHABLE", "WORDPRESS_NOT_CONNECTED", "CONNECTOR_FAILED", "NOT_BROKEN", "BAD_TARGET"]);

/**
 * Broken internal links on the main pages, with a 301 the person chooses per link. The
 * server checks again before it writes: the old address must still be missing and the new
 * one must answer.
 */
export function LinkCheckCard({ siteId, canApply }: { siteId: string; canApply: boolean }) {
  const t = useTranslations("SiteCockpit.linkCheck");
  const [scan, setScan] = useState<Scan | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const api = `/api/sites/${siteId}/seo-geo/link-check`;

  const fail = (code: unknown) => setError(typeof code === "string" && ERRORS.has(code) ? code : "GENERIC");
  const post = async (payload: Record<string, unknown>) => {
    const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const body = await response.json().catch(() => ({}));
    return { ok: response.ok && body?.success, body };
  };

  const run = async () => {
    setBusy("scan");
    setError(null);
    setAdded(new Set());
    try {
      const { ok, body } = await post({ action: "scan" });
      if (!ok) return fail(body?.error);
      setScan({ pages: body.pages ?? [], summary: body.summary, suggestions: body.suggestions ?? {} });
      setChoice(Object.fromEntries(Object.entries((body.suggestions ?? {}) as Record<string, TargetOption[]>).filter(([, list]) => list.length > 0).map(([from, list]) => [from, list[0].path])));
    } catch {
      fail("GENERIC");
    } finally {
      setBusy(null);
    }
  };

  const redirect = async (problem: LinkProblem) => {
    const to = choice[problem.path];
    if (!to) return;
    setBusy(problem.path);
    setError(null);
    try {
      const { ok, body } = await post({ action: "apply", redirects: [{ from: problem.path, to }] });
      if (!ok) return fail(body?.error);
      setAdded((current) => new Set(current).add(problem.path));
    } catch {
      fail("GENERIC");
    } finally {
      setBusy(null);
    }
  };

  const summary = scan?.summary;
  const broken = summary?.problems.filter((p) => p.kind === "broken") ?? [];
  const chains = summary?.problems.filter((p) => p.kind === "chain") ?? [];

  return (
    <section className="gs-card rounded-lg border p-4 space-y-4" style={{ borderColor: "var(--border-default)" }} aria-labelledby="link-check-title">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="link-check-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy !== null}
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
          style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
        >
          {busy === "scan" && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
          {busy === "scan" ? t("checking") : scan ? t("checkAgain") : t("check")}
        </button>
      </header>

      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}

      {summary && (
        <div className="space-y-3">
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
            {t("summary", { checked: summary.checked, pages: scan!.pages.length })}
            {summary.unchecked > 0 && ` ${t("unchecked", { count: summary.unchecked })}`}
          </p>
          {broken.length === 0 && chains.length === 0 && <p className="text-sm text-emerald-400">{t("clean")}</p>}

          {broken.map((problem) => {
            const options = scan!.suggestions[problem.path] ?? [];
            const canFix = !problem.path.includes("?");
            const done = added.has(problem.path);
            return (
              <div key={problem.url} className="space-y-2 rounded-md border p-3" style={{ borderColor: "var(--border-default)" }}>
                <p className="text-sm" style={{ color: "var(--text-primary)" }}>
                  <span className="mr-2 rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] text-red-400">{t("missing", { status: problem.status })}</span>
                  {problem.path}
                </p>
                <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
                  {t("foundOn", { pages: problem.foundOn.map((f) => (f.text ? `${f.path} (“${f.text}”)` : f.path)).join(", ") })}
                </p>
                {done ? (
                  <p className="text-xs text-emerald-400">{t("added")} {t("undoHint")}</p>
                ) : !canFix ? (
                  <p className="text-xs text-amber-400">{t("queryString")}</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-xs" style={{ color: "var(--text-subtle)" }}>
                      {t("redirectTo")}{" "}
                      <select
                        className="ml-1 rounded-md border bg-transparent px-2 py-1 text-xs"
                        style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                        value={choice[problem.path] ?? ""}
                        onChange={(e) => setChoice({ ...choice, [problem.path]: e.target.value })}
                      >
                        <option value="">{t("choose")}</option>
                        {options.map((option) => (
                          <option key={option.path} value={option.path}>{option.title ? `${option.title} (${option.path})` : option.path}</option>
                        ))}
                        {!options.some((o) => o.path === "/") && <option value="/">{t("home")}</option>}
                      </select>
                    </label>
                    {canApply ? (
                      <button
                        type="button"
                        onClick={() => void redirect(problem)}
                        disabled={busy !== null || !choice[problem.path]}
                        className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        {busy === problem.path && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                        {busy === problem.path ? t("adding") : t("addRedirect")}
                      </button>
                    ) : (
                      <span className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("notConnected")}</span>
                    )}
                    {options.length === 0 && <span className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("noSimilar")}</span>}
                  </div>
                )}
              </div>
            );
          })}

          {chains.map((problem) => (
            <div key={problem.url} className="space-y-1 rounded-md border p-3" style={{ borderColor: "var(--border-default)" }}>
              <p className="text-sm" style={{ color: "var(--text-primary)" }}>
                <span className="mr-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-400">{t("chain")}</span>
                {problem.path}
              </p>
              <p className="text-xs" style={{ color: "var(--text-subtle)" }}>
                {t("chainText", { hops: problem.hops, final: problem.finalPath ?? "/" })} {t("foundOn", { pages: problem.foundOn.map((f) => f.path).join(", ") })}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
