// components/site-cockpit/FixPanel.tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, Circle, Loader2, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { StoredScan } from "@/lib/cockpit/stored";
import { groupFixes, fixProgress, type FixIssue, type FixState } from "@/lib/cockpit/fixPanel";

interface FixPanelProps {
  siteId: string;
  locale: string;
  scan: StoredScan;
  /** Counts up each time the user asks (for example from the banner) to fix everything. */
  runRequest: { id: number; category?: string };
  onRescan: () => void;
  /** Called once after any fix has been applied. */
  onFixed?: () => void;
  /** Lives inside the next-step card: no frame or header of its own, the card's button starts it. */
  embedded?: boolean;
  /** Reports where the fixes are, so the card above can show it. */
  onState?: (state: { running: boolean; done: number; total: number }) => void;
}

type RunInfo = { runId: string | null; verified: boolean };

/**
 * The scan's automatic fixes for a connected WordPress site, applied one after another.
 * Every item shows where it is (waiting, working, fixed, failed) and can be undone.
 */
export function FixPanel({ siteId, locale, scan, runRequest, onRescan, onFixed, embedded, onState }: FixPanelProps) {
  const t = useTranslations("SiteCockpit.fixPanel");
  const tLabels = useTranslations("SiteCockpit.focus.labels");
  const tFindings = useTranslations("Findings");
  const [issues, setIssues] = useState<FixIssue[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [states, setStates] = useState<Record<string, FixState>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<Record<string, RunInfo>>({});
  const [running, setRunning] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The fixable issues come from the saved scan report.
  useEffect(() => {
    let cancelled = false;
    setIssues(null);
    setLoadFailed(false);
    (async () => {
      try {
        const res = await fetch(`/api/scan/result?id=${encodeURIComponent(scan.jobId)}`, { cache: "no-store" });
        const body = res.ok ? await res.json() : null;
        const list = (body?.report?.issues ?? []) as FixIssue[];
        if (cancelled) return;
        if (!Array.isArray(body?.report?.issues)) return setLoadFailed(true);
        setIssues(list.filter((issue) => typeof issue.fixerId === "string" && issue.fixerId));
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [scan.jobId]);

  const setMany = <T,>(setter: (fn: (prev: Record<string, T>) => Record<string, T>) => void, ids: string[], value: T) =>
    setter((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, value])) }));

  /** Applies one fixer (it may cover several findings) and records the outcome on each. */
  const applyFixer = useCallback(
    async (fixerId: string, group: FixIssue[]) => {
      const ids = group.map((issue) => issue.id);
      setMany(setStates, ids, "working");
      setMany(setErrors, ids, "");
      const first = group[0];
      try {
        const res = await fetch(`/api/sites/${siteId}/wordpress/remediate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            locale,
            findings: [
              {
                id: first.id,
                actionId: fixerId,
                title: first.title,
                severity: first.severity,
                category: first.category,
                automationLevel: "auto",
                safetyLevel: "safe",
              },
            ],
          }),
        });
        const body = await res.json().catch(() => null);
        const item = Array.isArray(body?.items) ? body.items[0] : undefined;
        if (!alive.current) return false;
        if (!res.ok || !item || (item.reason !== "verified" && item.reason !== "verification_failed")) {
          setMany(setStates, ids, "failed");
          setMany(
            setErrors,
            ids,
            item?.reason === "connector_update"
              ? t("errors.connectorUpdate")
              : item?.reason === "awaiting_approval"
                ? t("errors.awaitingApproval")
                : t("errors.generic"),
          );
          return false;
        }
        setMany(setRuns, ids, { runId: item.runId ?? null, verified: item.reason === "verified" });
        setMany(setStates, ids, "fixed");
        onFixed?.();
        return true;
      } catch {
        if (!alive.current) return false;
        setMany(setStates, ids, "failed");
        setMany(setErrors, ids, t("errors.network"));
        return false;
      }
    },
    [siteId, locale, t, onFixed],
  );

  /** Runs the given fixers in order; the others wait their turn. */
  const run = useCallback(
    async (only?: string[]) => {
      if (!issues || running) return;
      const groups = groupFixes(issues).filter((g) => !only || only.includes(g.fixerId));
      const pending = groups.filter((g) => g.issues.some((i) => (states[i.id] ?? "idle") !== "fixed"));
      if (pending.length === 0) return;
      setRunning(true);
      pending.forEach((g) => setMany(setStates, g.issues.map((i) => i.id), "waiting"));
      for (const g of pending) {
        if (!alive.current) break;
        await applyFixer(g.fixerId, g.issues);
      }
      if (alive.current) setRunning(false);
    },
    // `states` is read once, when the run starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [issues, running, applyFixer],
  );

  // "Fix all" (the banner) or one category's fixes (its card) asked for elsewhere on the page.
  const lastRequest = useRef(0);
  useEffect(() => {
    if (runRequest.id > lastRequest.current && issues) {
      lastRequest.current = runRequest.id;
      const category = runRequest.category;
      void run(category ? groupFixes(issues.filter((issue) => issue.category === category)).map((g) => g.fixerId) : undefined);
    }
  }, [runRequest, issues, run]);

  const undo = useCallback(
    async (fixerId: string, group: FixIssue[]) => {
      const ids = group.map((issue) => issue.id);
      const runId = runs[ids[0]]?.runId;
      if (!runId) return;
      setMany(setStates, ids, "working");
      try {
        const res = await fetch(`/api/sites/${siteId}/wordpress/rollback`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ actionRunIds: [runId] }),
        });
        const body = await res.json().catch(() => null);
        if (!alive.current) return;
        if (res.ok && body?.success) {
          setMany(setStates, ids, "idle");
          setRuns((prev) => {
            const next = { ...prev };
            ids.forEach((id) => delete next[id]);
            return next;
          });
        } else {
          setMany(setStates, ids, "fixed");
          setMany(setErrors, ids, t("errors.undo"));
        }
      } catch {
        if (alive.current) {
          setMany(setStates, ids, "fixed");
          setMany(setErrors, ids, t("errors.network"));
        }
      }
    },
    [siteId, runs, t],
  );

  const progress = issues ? fixProgress(issues, states) : { done: 0, total: 0 };
  useEffect(() => {
    onState?.({ running, done: progress.done, total: progress.total });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, progress.done, progress.total]);

  if (loadFailed) {
    return (
      <div className="rounded-2xl border p-5 text-sm" style={{ borderColor: "var(--border-default)", background: "var(--header-bg)", color: "var(--text-subtle)" }}>
        {t("errors.load")}
      </div>
    );
  }
  if (!issues || issues.length === 0) return null;

  const groups = groupFixes(issues);
  const { done, total } = progress;
  const allDone = done === total;
  const ctaClass =
    "gs-btn gs-btn-primary inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60";

  return (
    <div
      id="fix-panel"
      className={embedded ? "scroll-mt-4 border-t pt-4" : "scroll-mt-4 rounded-2xl border p-5"}
      style={embedded ? { borderColor: "var(--border-default)" } : { borderColor: "var(--border-default)", background: "var(--header-bg)" }}
      aria-live="polite"
    >
      {!embedded && (
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-semibold" style={{ color: "var(--text-default)" }}>
            {allDone ? t("doneTitle") : t("title")}
          </h2>
          <p className="mt-0.5 text-sm" style={{ color: "var(--text-subtle)" }}>
            {allDone ? t("doneDetail") : t("note", { count: total })}
          </p>
        </div>
        {allDone ? (
          <button type="button" onClick={onRescan} className={ctaClass}>
            {t("rescan")}
          </button>
        ) : (
          <button type="button" onClick={() => void run()} disabled={running} className={ctaClass}>
            {running ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : null}
            {running ? t("working") : t("fixAll", { count: total - done })}
          </button>
        )}
      </div>
      )}

      {(running || done > 0) && (
        <div className={embedded ? "" : "mt-4"}>
          <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--border-default)" }}>
            <div
              className="h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none"
              style={{ width: `${Math.round((done / total) * 100)}%`, background: "var(--color-primary-500)" }}
            />
          </div>
          <div className="mt-1 text-xs tabular-nums" style={{ color: "var(--text-subtle)" }}>
            {t("progress", { done, total })}
          </div>
        </div>
      )}

      <div className={embedded ? "mt-4 space-y-5" : "mt-5 space-y-5"}>
        {Array.from(new Set(issues.map((i) => i.category))).map((category) => {
          const inCategory = groups.filter((g) => g.issues[0].category === category);
          const open = inCategory.filter((g) => g.issues.some((i) => (states[i.id] ?? "idle") !== "fixed"));
          return (
            <div key={category}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-[0.15em]" style={{ color: "var(--text-subtle)" }}>
                  {tLabels.has(category) ? tLabels(category) : category}
                </h3>
                {groups.some((g) => g.issues[0].category !== category) && open.length > 0 && !running && (
                  <button
                    type="button"
                    onClick={() => void run(open.map((g) => g.fixerId))}
                    className="cursor-pointer text-xs font-medium underline underline-offset-2 hover:opacity-80"
                    style={{ color: "var(--color-primary-500)" }}
                  >
                    {t("fixCategory", {
                      category: tLabels.has(category) ? tLabels(category) : category,
                      count: open.reduce((sum, g) => sum + g.issues.length, 0),
                    })}
                  </button>
                )}
              </div>
              <ul className="mt-2 space-y-2">
                {inCategory.flatMap((g) =>
                  g.issues.map((issue, index) => {
                    const state = states[issue.id] ?? "idle";
                    return (
                      <li key={issue.id} className="flex items-start gap-3 text-sm">
                        <span className="mt-0.5 shrink-0">
                          {state === "fixed" ? (
                            <CheckCircle className="h-4 w-4" style={{ color: "var(--color-success)" }} />
                          ) : state === "working" ? (
                            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" style={{ color: "var(--color-primary-500)" }} />
                          ) : state === "failed" ? (
                            <AlertTriangle className="h-4 w-4" style={{ color: "var(--status-warning, #f59e0b)" }} />
                          ) : (
                            <Circle className="h-4 w-4" style={{ color: "var(--text-subtle)", opacity: state === "waiting" ? 0.6 : 1 }} />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div style={{ color: "var(--text-default)" }}>
                            {tFindings.has(`${issue.id}.title`) ? tFindings(`${issue.id}.title`) : issue.title}
                          </div>
                          {state === "fixed" && runs[issue.id] && !runs[issue.id].verified && (
                            <div className="text-xs" style={{ color: "var(--text-subtle)" }}>{t("notConfirmed")}</div>
                          )}
                          {errors[issue.id] && (
                            <div className="text-xs" style={{ color: "var(--status-warning, #f59e0b)" }}>{errors[issue.id]}</div>
                          )}
                        </div>
                        {state === "fixed" && index === 0 && runs[issue.id]?.runId && (
                          <button
                            type="button"
                            onClick={() => void undo(g.fixerId, g.issues)}
                            className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs underline underline-offset-2 hover:opacity-80"
                            style={{ color: "var(--text-subtle)" }}
                          >
                            <Undo2 className="h-3 w-3" />
                            {t("undo")}
                          </button>
                        )}
                      </li>
                    );
                  }),
                )}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
