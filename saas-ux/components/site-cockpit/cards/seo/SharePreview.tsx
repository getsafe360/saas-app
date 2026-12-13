// components/site-cockpit/cards/seo/SharePreview.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ImageOff, Loader2, RefreshCw, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import type { SharePreview as SharePreviewData } from "@/lib/engine/seo/share-preview";

const ERRORS = new Set(["RATE_LIMITED", "SITE_UNREACHABLE", "INVALID_PATH"]);
type Platform = "facebook" | "x";

/**
 * What a link to the home page looks like when it is shared, read from the live
 * page the way a platform's crawler reads it, with what to fix. Facts only.
 */
export function SharePreview({ siteId }: { siteId: string }) {
  const t = useTranslations("SiteCockpit.sharePreview");
  const [preview, setPreview] = useState<SharePreviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [platform, setPlatform] = useState<Platform>("facebook");
  const [imageBroken, setImageBroken] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/sites/${siteId}/seo-geo/share-preview`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.preview) {
        setError(ERRORS.has(body?.error) ? body.error : "GENERIC");
        return;
      }
      setPreview(body.preview as SharePreviewData);
      setImageBroken(false);
    } catch {
      setError("GENERIC");
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  const showImage = Boolean(preview?.image) && !imageBroken;
  const large = platform === "facebook" || preview?.twitterCard === "summary_large_image";
  const fellBack = preview && (preview.sources.title === "page" || preview.sources.description === "page");

  return (
    <section className="gs-card rounded-lg border p-4 space-y-4" style={{ borderColor: "var(--border-default)" }} aria-labelledby="share-preview-title">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 id="share-preview-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>
            {t("title")}
          </h2>
          <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="gs-btn gs-btn-secondary inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs"
        >
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          {t("refresh")}
        </button>
      </header>

      {error && (
        <p role="alert" className="text-xs text-red-300">
          {t(`errors.${error}`)}
        </p>
      )}

      {preview && (
        <div className="grid gap-4 md:grid-cols-[minmax(0,26rem)_1fr]">
          <div className="space-y-2">
            <div role="tablist" aria-label={t("platforms")} className="flex gap-1">
              {(["facebook", "x"] as const).map((key) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={platform === key}
                  type="button"
                  onClick={() => setPlatform(key)}
                  className="rounded-md border px-2 py-1 text-xs"
                  style={{
                    borderColor: platform === key ? "var(--text-primary)" : "var(--border-default)",
                    color: platform === key ? "var(--text-primary)" : "var(--text-subtle)",
                  }}
                >
                  {t(`platform.${key}`)}
                </button>
              ))}
            </div>

            <div className="overflow-hidden rounded-lg border" style={{ borderColor: "var(--border-default)", background: "var(--background-default)" }}>
              {large && (
                <div className="flex aspect-[1.91/1] w-full items-center justify-center" style={{ background: "var(--card-bg)" }}>
                  {showImage ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the site's own share image, shown as a crawler sees it
                    <img src={preview.image!} alt={preview.imageAlt} className="h-full w-full object-cover" onError={() => setImageBroken(true)} />
                  ) : (
                    <span className="flex flex-col items-center gap-1 text-xs" style={{ color: "var(--text-subtle)" }}>
                      <ImageOff className="h-6 w-6" aria-hidden />
                      {t("noImage")}
                    </span>
                  )}
                </div>
              )}
              <div className="space-y-0.5 p-3">
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "var(--text-subtle)" }}>
                  {platform === "facebook" ? preview.host : preview.siteName}
                </p>
                <p className="line-clamp-2 text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
                  {preview.title || t("noTitle")}
                </p>
                {preview.description && (
                  <p className="line-clamp-2 text-xs" style={{ color: "var(--text-subtle)" }}>{preview.description}</p>
                )}
              </div>
            </div>
            {fellBack && <p className="text-[11px]" style={{ color: "var(--text-subtle)" }}>{t("fallback")}</p>}
          </div>

          <div>
            {preview.issues.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-emerald-400">
                <CheckCircle2 className="h-4 w-4" aria-hidden /> {t("allGood")}
              </p>
            ) : (
              <ul className="space-y-2">
                {preview.issues.map((issue) => (
                  <li key={issue.code} className="flex items-start gap-2 text-xs" style={{ color: "var(--text-default)" }}>
                    {issue.level === "fail" ? (
                      <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-400" aria-hidden />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-400" aria-hidden />
                    )}
                    <span>{t(`issues.${issue.code}`)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
