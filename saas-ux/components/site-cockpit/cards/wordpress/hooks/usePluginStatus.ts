// components/site-cockpit/cards/wordpress/hooks/usePluginStatus.ts
"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type PluginState = "checking" | "found" | "missing";

const RECHECK_MS = 5000;

/**
 * Is the GetSafe 360 AI plugin answering on the site? Checks when the connect step opens, then
 * every few seconds while the tab is visible, so the step can move on the moment the plugin is
 * active. Stops once it is found.
 */
export function usePluginStatus(siteId: string | undefined) {
  const [state, setState] = useState<PluginState>("checking");
  const [version, setVersion] = useState<string | null>(null);
  const inFlight = useRef(false);
  const found = useRef(false);

  const check = useCallback(async () => {
    if (!siteId || inFlight.current || found.current) return;
    inFlight.current = true;
    try {
      const res = await fetch(`/api/sites/${encodeURIComponent(siteId)}/plugin-status`, { cache: "no-store" });
      const body = res.ok ? await res.json() : null;
      if (body?.detected === true) {
        found.current = true;
        setVersion(typeof body.version === "string" ? body.version : null);
        setState("found");
      } else {
        setState("missing");
      }
    } catch {
      setState((prev) => (prev === "checking" ? "missing" : prev));
    } finally {
      inFlight.current = false;
    }
  }, [siteId]);

  useEffect(() => {
    void check();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void check();
    }, RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [check]);

  /** For the "check again" button: shows the spinner again while it looks. */
  const recheck = useCallback(() => {
    if (found.current) return;
    setState("checking");
    void check();
  }, [check]);

  return { state, version, recheck };
}
