"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Profile } from "@/lib/seo/brand-profiles";

interface State {
  stored: string[];
  found: Profile[];
  needsOrganization: boolean;
  updateNeeded: boolean;
}

const ERRORS = new Set(["RATE_LIMITED", "WORDPRESS_NOT_CONNECTED", "CONNECTOR_UPDATE", "CONNECTOR_FAILED", "NO_PROFILES", "SEO_PLUGIN"]);

/**
 * The business's official profiles (the `sameAs` list of its Organization markup). The page
 * already links to some of them; the person ticks which are theirs, may add another address,
 * and the connector stores the list. Undo restores the previous one.
 */
export function BrandProfilesCard({ siteId, canApply }: { siteId: string; canApply: boolean }) {
  const t = useTranslations("SiteCockpit.brandProfiles");
  const [state, setState] = useState<State | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [extra, setExtra] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ count: number; onPage: boolean | null } | null>(null);
  const api = `/api/sites/${siteId}/seo-geo/brand-profiles`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(api, { cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (cancelled || !response.ok || !body?.success || !body.available) return;
        const found = (body.found ?? []) as Profile[];
        setState({ stored: body.stored ?? [], found, needsOrganization: Boolean(body.needsOrganization), updateNeeded: Boolean(body.updateNeeded) });
        setPicked(Object.fromEntries(found.map((p) => [p.url, true])));
      } catch {
        /* the card stays hidden */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const chosen = [...(state?.found ?? []).filter((p) => picked[p.url]).map((p) => p.url), ...extras];

  const addExtra = () => {
    const value = extra.trim();
    if (!/^https:\/\/\S+$/i.test(value) || extras.includes(value)) return;
    setExtras([...extras, value]);
    setExtra("");
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", urls: chosen }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) return setError(typeof body?.error === "string" && ERRORS.has(body.error) ? body.error : "GENERIC");
      setDone({ count: (body.added ?? []).length, onPage: body.onPage ?? null });
      setState(null);
    } catch {
      setError("GENERIC");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <section className="gs-card rounded-lg border p-4 space-y-1" style={{ borderColor: "var(--border-default)" }} aria-live="polite">
        <p className="text-sm font-medium text-emerald-400">{t("done", { count: done.count })}</p>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{done.onPage === false ? t("cacheNote") : t("onPage")} {t("undoHint")}</p>
      </section>
    );
  }
  if (!state || (state.found.length === 0 && state.stored.length === 0 && !canApply)) return null;

  return (
    <section className="gs-card rounded-lg border p-4 space-y-3" style={{ borderColor: "var(--border-default)" }} aria-labelledby="brand-profiles-title">
      <header>
        <h2 id="brand-profiles-title" className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>{t("title")}</h2>
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("subtitle")}</p>
      </header>

      {error && <p role="alert" className="text-xs text-red-400">{t(`errors.${error}`)}</p>}
      {state.updateNeeded && <p className="text-xs text-amber-400">{t("errors.CONNECTOR_UPDATE")}</p>}

      {state.stored.length > 0 && (
        <div>
          <p className="text-xs font-medium" style={{ color: "var(--text-subtle)" }}>{t("stored")}</p>
          <ul className="mt-1 space-y-0.5 text-xs" style={{ color: "var(--text-primary)" }}>
            {state.stored.map((url) => <li key={url} className="truncate">{url}</li>)}
          </ul>
        </div>
      )}

      {state.found.length > 0 ? (
        <div className="space-y-1">
          <p className="text-xs font-medium" style={{ color: "var(--text-subtle)" }}>{t("found")}</p>
          {state.found.map((profile) => (
            <label key={profile.url} className="flex items-start gap-2 text-sm" style={{ color: "var(--text-primary)" }}>
              <input type="checkbox" className="mt-1" checked={Boolean(picked[profile.url])} onChange={(e) => setPicked({ ...picked, [profile.url]: e.target.checked })} />
              <span className="truncate">{profile.url}</span>
            </label>
          ))}
        </div>
      ) : (
        <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("noneFound")}</p>
      )}

      {extras.length > 0 && (
        <ul className="space-y-0.5 text-xs" style={{ color: "var(--text-primary)" }}>
          {extras.map((url) => <li key={url} className="truncate">+ {url}</li>)}
        </ul>
      )}

      {canApply && !state.updateNeeded ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="min-w-0 flex-1 rounded-md border bg-transparent px-2 py-1 text-sm"
              style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
              value={extra}
              placeholder="https://"
              aria-label={t("extraLabel")}
              maxLength={300}
              onChange={(e) => setExtra(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addExtra()}
            />
            <button type="button" onClick={addExtra} className="rounded-md border px-2.5 py-1 text-xs font-medium" style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}>{t("add")}</button>
          </div>
          {state.needsOrganization && <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("needsOrganization")}</p>}
          <button
            type="button"
            onClick={() => void apply()}
            disabled={busy || chosen.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {busy ? t("applying") : t("apply", { count: chosen.length })}
          </button>
        </div>
      ) : (
        !state.updateNeeded && <p className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("notConnected")}</p>
      )}
    </section>
  );
}
