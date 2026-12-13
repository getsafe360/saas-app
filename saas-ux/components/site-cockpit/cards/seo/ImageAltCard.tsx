"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { AltCandidate } from "@/lib/seo/image-alt";

interface DraftImage {
  src: string;
  alt: string;
  state: "draft" | "decorative" | "unreadable";
  keep: boolean;
}
interface Draft {
  path: string;
  images: DraftImage[];
}
interface Saved {
  applied: number;
  shown: number;
}

const ERRORS = new Set(["NO_CRAWL", "RATE_LIMITED", "AI_UNAVAILABLE", "INVALID_PATH", "SITE_UNREACHABLE", "WORDPRESS_NOT_CONNECTED", "CONNECTOR_FAILED", "NOT_ON_PAGE"]);
const fileName = (src: string) => {
  try {
    return decodeURIComponent(new URL(src).pathname.split("/").pop() || src);
  } catch {
    return src;
  }
};

/**
 * Alt text for images that have none. Claude looks at each image of the page; the person
 * reads and edits the text; the connector saves it in the Media library, never over text
 * that is already there. After saving, the page is read again to say whether it shows it.
 */
export function ImageAltCard({ siteId, canApply }: { siteId: string; canApply: boolean }) {
  const t = useTranslations("SiteCockpit.imageAlt");
  const [candidates, setCandidates] = useState<AltCandidate[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [empty, setEmpty] = useState<string | null>(null);

  const fail = (code: unknown) => setError(typeof code === "string" && ERRORS.has(code) ? code : "GENERIC");
  const api = `/api/sites/${siteId}/seo-geo/image-alt`;

  const load = useCallback(async () => {
    try {
      const response = await fetch(api, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (response.ok && Array.isArray(body?.candidates)) setCandidates(body.candidates as AltCandidate[]);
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

  const start = async (path: string) => {
    setBusy(path);
    setError(null);
    setSaved(null);
    setEmpty(null);
    setDraft(null);
    try {
      const { ok, body } = await post({ action: "draft", path });
      if (!ok) return fail(body?.error);
      const images: DraftImage[] = (body.images ?? []).map((image: Omit<DraftImage, "keep">) => ({ ...image, keep: image.state === "draft" }));
      if (!images.some((image) => image.state === "draft")) return setEmpty(path);
      setDraft({ path, images });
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
      const items = draft.images.filter((image) => image.keep && image.state === "draft" && image.alt.trim()).map((image) => ({ src: image.src, alt: image.alt }));
      const { ok, body } = await post({ action: "apply", path: draft.path, items });
      if (!ok) return fail(body?.error);
      const results: Array<{ applied: boolean; shownOnPage: boolean }> = body.saved ?? [];
      const applied = results.filter((r) => r.applied).length;
      if (applied === 0) return setError("CONNECTOR_FAILED");
      setSaved({ applied, shown: results.filter((r) => r.shownOnPage).length });
      setDraft(null);
    } catch {
      fail("GENERIC");
    } finally {
      setBusy(null);
    }
  };

  if (!candidates || candidates.length === 0) return null;
  const chosen = draft ? draft.images.filter((image) => image.keep && image.state === "draft").length : 0;

  return (
    <section className="gs-card rounded-lg border p-4 space-y-4" style={{ borderColor: "var(--border-default)" }} aria-labelledby="image-alt-title">
      <header>
        <h2 id="image-alt-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
      </header>

      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}
      {saved && (
        <p className="text-xs text-emerald-400">
          {t("saved", { count: saved.applied })} {saved.shown < saved.applied ? t("notShown", { count: saved.applied - saved.shown }) : t("shown")} {t("undoHint")}
        </p>
      )}

      <ul className="space-y-2">
        {candidates.map((candidate) => (
          <li key={candidate.path} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2" style={{ borderColor: "var(--border-default)" }}>
            <span className="truncate text-sm" style={{ color: "var(--text-primary)" }}>
              {candidate.path} <span className="text-xs" style={{ color: "var(--text-subtle)" }}>· {t("missing", { count: candidate.missing })}</span>
            </span>
            <button
              type="button"
              onClick={() => void start(candidate.path)}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
              style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
            >
              {busy === candidate.path && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
              {busy === candidate.path ? t("reading") : t("describe")}
            </button>
            {empty === candidate.path && <p className="w-full text-xs text-amber-400">{t("none")}</p>}
          </li>
        ))}
      </ul>

      {draft && (
        <div className="space-y-3 rounded-md border p-3" style={{ borderColor: "var(--border-default)" }}>
          <p className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>{t("review", { path: draft.path })}</p>
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("reviewNote")}</p>

          {draft.images.map((image, i) => (
            <div key={image.src} className="flex gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- a customer's own image, shown for review */}
              <img src={image.src} alt="" loading="lazy" className="h-16 w-16 flex-none rounded-md object-cover" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-xs" style={{ color: "var(--text-subtle)" }}>{fileName(image.src)}</p>
                {image.state === "draft" ? (
                  <label className="flex items-start gap-2 text-sm" style={{ color: "var(--text-primary)" }}>
                    <input type="checkbox" className="mt-2" checked={image.keep} onChange={(e) => setDraft({ ...draft, images: draft.images.map((x, j) => (j === i ? { ...x, keep: e.target.checked } : x)) })} />
                    <input
                      className="w-full rounded-md border bg-transparent px-2 py-1 text-sm"
                      style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                      value={image.alt}
                      maxLength={125}
                      aria-label={fileName(image.src)}
                      onChange={(e) => setDraft({ ...draft, images: draft.images.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)) })}
                    />
                  </label>
                ) : (
                  <p className="text-xs text-amber-400">{t(image.state === "decorative" ? "decorative" : "unreadable")}</p>
                )}
              </div>
            </div>
          ))}

          <div className="flex items-center gap-3">
            {canApply ? (
              <button
                type="button"
                onClick={() => void apply()}
                disabled={busy !== null || chosen === 0}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {busy === "apply" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                {busy === "apply" ? t("applying") : t("apply", { count: chosen })}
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
