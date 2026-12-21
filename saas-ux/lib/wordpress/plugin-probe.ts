// lib/wordpress/plugin-probe.ts
//
// Is the GetSafe 360 AI plugin answering on this site? Used when a pairing code is created and by
// the connect step, which checks again every few seconds so it can move on as soon as the
// plugin is active.
import "server-only";
import { fetchFollowingSafely } from "@/lib/net/safeFetch";
import { isPublicUrlResolved } from "@/lib/net/isPublicUrlResolved";

export type PluginProbe = { detected: boolean; version: string | null };

// The plugin answers { pong: true, version, site }; older builds answered { ok: true }.
async function probeOnce(siteUrl: string, path: string, signal: AbortSignal): Promise<PluginProbe> {
  try {
    // Redirects are followed hop by hop and every hop must be a public address, so a
    // typed-in URL cannot make this server reach internal hosts.
    const res = await fetchFollowingSafely(new URL(path, siteUrl).toString(), {
      method: "GET",
      headers: { "user-agent": "GetSafe360/0.1 (+connect-probe)" },
      cache: "no-store",
      timeoutMs: 3500, // WordPress REST can take 2s+ on shared hosting
      signal,
      validate: isPublicUrlResolved,
    });
    if (!res.ok) return { detected: false, version: null };
    const j = await res.json().catch(() => null);
    if (!j || (j.pong !== true && j.ok !== true)) return { detected: false, version: null };
    const version = typeof j.version === "string" ? j.version.slice(0, 32) : null;
    return { detected: true, version };
  } catch {
    return { detected: false, version: null };
  }
}

async function probePlugin(siteUrl: string, signal: AbortSignal): Promise<PluginProbe> {
  const paths = [
    "/wp-json/getsafe360/v1/ping",
    "/?rest_route=/getsafe360/v1/ping",
    // legacy namespace fallback
    "/wp-json/getsafe/v1/ping",
    "/?rest_route=/getsafe/v1/ping",
  ];
  const urls = [siteUrl];
  try {
    const flipped = new URL(siteUrl);
    flipped.protocol = flipped.protocol === "http:" ? "https:" : "http:";
    urls.push(flipped.toString());
  } catch { /* ignore */ }

  // First probe that finds the plugin wins; misses reject so Promise.any keeps waiting.
  const probes = urls.flatMap((u) =>
    paths.map((p) =>
      probeOnce(u, p, signal).then((r) => {
        if (!r.detected) throw new Error("miss");
        return r;
      }),
    ),
  );
  return Promise.any(probes).catch(() => ({ detected: false, version: null }));
}

/** Best-effort UX signal: gives up after deadlineMs so pairing is never held up by a slow site. */
export async function probePluginWithDeadline(siteUrl: string, deadlineMs: number): Promise<PluginProbe> {
  const miss: PluginProbe = { detected: false, version: null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  // One controller for every probe: aborted on the first hit, on the deadline, or on error,
  // so no request or body read outlives the pairing response.
  const shared = new AbortController();
  try {
    return await Promise.race([
      probePlugin(siteUrl, shared.signal),
      new Promise<PluginProbe>((resolve) => {
        timer = setTimeout(() => resolve(miss), deadlineMs);
      }),
    ]);
  } catch {
    return miss;
  } finally {
    clearTimeout(timer);
    shared.abort();
  }
}
