// saas-ux/app/api/analyze-facts/route.ts
import { NextRequest } from "next/server";
import { preScan } from "@/lib/analyzer/preScan";
import { isPublicUrlResolved } from "@/lib/net/isPublicUrlResolved";
import { balanceTags } from "@/lib/net/sanitizeHtml";
import { isAdminRequest } from "@/lib/server/isAdminRequest";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { getRedisCredentials } from "@/lib/api/redis";
import { getDb } from "@/lib/db/drizzle";
import { getDrizzle } from "@/lib/db/postgres";
import { syncWordPressUndos } from "@/lib/wordpress/approval-sync";
import { sites, users, wordpressSiteSnapshots } from "@/lib/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { getUser } from "@/lib/db/queries";
import { currentUser } from "@clerk/nextjs/server";
import type { WordPressConnection } from "@/lib/wordpress/auth";
import { createWordPressClient } from "@/lib/wordpress/client";
import {
  buildSnapshot,
  buildWordPressTelemetry,
  fetchLatestWordPressCoreRelease,
  persistWordPressSnapshot,
} from "@/lib/wordpress/inspect";
import type { WordPressSiteSnapshot } from "@/lib/wordpress/types";
import { parseWordPressAudit } from "@/lib/wordpress/audit-types";
import { probeEmailDns } from "@/lib/engine/security/email-dns-probe";
import { evaluateWordPressHealthFromApiData } from "@/lib/engine/wordpress/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Connector pull + read-only audit (file scans capped at 4 s plugin-side) + pre-scan.
export const maxDuration = 60;

// Accepts both KV_REST_API_* and UPSTASH_REDIS_REST_* naming — see
// lib/api/redis.ts. Reading only the latter meant rate limiting was off in
// production, where only the KV_* pair is set.
const redisCreds = getRedisCredentials();
const redis = redisCreds ? new Redis(redisCreds) : null;

const ratelimit = redis
  ? new Ratelimit({ redis, limiter: Ratelimit.fixedWindow(30, "1 m") })
  : null;

function normalizeInput(raw: string) {
  const s = (raw || "").trim();
  if (!s) return s;
  try {
    const candidate = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    const url = new URL(candidate);
    url.hash = "";
    url.search = "";
    return url.toString();
  } catch {
    return raw;
  }
}

async function getHostIP(url: string): Promise<string | undefined> {
  try {
    const dns = await import('dns');
    const { promisify } = await import('util');
    const lookup = promisify(dns.lookup);
    
    const hostname = new URL(url).hostname;
    const result = await lookup(hostname);
    return result.address;
  } catch {
    return undefined;
  }
}

/**
 * Helper to get favicon using multiple fallback strategies with caching
 * 
 * Strategy order:
 * 1. Check Redis cache (instant if cached)
 * 2. Google's favicon service (most reliable, handles all edge cases)
 * 3. Direct /favicon.ico check
 * 4. Parse HTML for <link rel="icon"> tags (comprehensive patterns)
 * 5. Return custom fallback icon (UI Avatars based on domain)
 */
async function getFavicon(url: string): Promise<string> {
  try {
    const parsedUrl = new URL(url);
    const origin = parsedUrl.origin;
    const domain = parsedUrl.hostname;
    
    // Strategy 0: Check Redis cache first (if available)
    if (redis) {
      try {
        const cacheKey = `favicon:${origin}`;
        const cached = await redis.get<string>(cacheKey);
        if (cached) {
          return cached;
        }
      } catch {
        // Cache read failed, continue to fetching
      }
    }
    
    // Strategy 1: Use Google's favicon service (most reliable)
    const googleFaviconUrl = `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(url)}&size=32`;
    
    try {
      const response = await fetch(googleFaviconUrl, {
        method: 'HEAD',
        signal: AbortSignal.timeout(3000),
      });
      
      if (response.ok) {
        // Cache the result
        if (redis) {
          try {
            await redis.set(`favicon:${origin}`, googleFaviconUrl, { ex: 86400 }); // 24h cache
          } catch {
            // Cache write failed, but we have the result
          }
        }
        return googleFaviconUrl;
      }
    } catch {
      // Google service failed, try next strategy
    }
    
    // Strategy 2: Try direct /favicon.ico
    const directFaviconUrl = `${origin}/favicon.ico`;
    try {
      const response = await fetch(directFaviconUrl, {
        method: 'HEAD',
        signal: AbortSignal.timeout(2000),
      });
      
      if (response.ok && response.headers.get('content-type')?.includes('image')) {
        // Cache the result
        if (redis) {
          try {
            await redis.set(`favicon:${origin}`, directFaviconUrl, { ex: 86400 });
          } catch {
            // Cache write failed, but we have the result
          }
        }
        return directFaviconUrl;
      }
    } catch {
      // Direct favicon.ico not found, try next strategy
    }
    
    // Strategy 3: Parse HTML for favicon link tags
    // Comprehensive patterns to catch buried favicons (like Joomla templates)
    try {
      const htmlResponse = await fetch(url, {
        signal: AbortSignal.timeout(3000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; SiteAnalyzer/1.0)',
        },
      });
      
      if (htmlResponse.ok) {
        // The favicon patterns below need only the head, so cap the body and neutralise
        // unclosed "<" (hostile pages make these regexes catastrophically slow).
        const html = balanceTags((await htmlResponse.text()).slice(0, 1_000_000));
        
        // Comprehensive favicon patterns - order matters (most specific first)
        const iconPatterns = [
          // Standard formats with type attribute
          /<link[^>]*rel=["'](?:shortcut )?icon["'][^>]*type=["']image\/[^"']+["'][^>]*href=["']([^"']+)["']/i,
          /<link[^>]*href=["']([^"']+)["'][^>]*type=["']image\/[^"']+["'][^>]*rel=["'](?:shortcut )?icon["']/i,
          
          // Apple touch icons (high quality)
          /<link[^>]*rel=["']apple-touch-icon["'][^>]*href=["']([^"']+)["']/i,
          /<link[^>]*href=["']([^"']+)["'][^>]*rel=["']apple-touch-icon["']/i,
          
          // Standard icon formats
          /<link[^>]*rel=["']icon["'][^>]*href=["']([^"']+)["']/i,
          /<link[^>]*rel=["']shortcut icon["'][^>]*href=["']([^"']+)["']/i,
          /<link[^>]*href=["']([^"']+)["'][^>]*rel=["']icon["']/i,
          /<link[^>]*href=["']([^"']+)["'][^>]*rel=["']shortcut icon["']/i,
          
          // Mask icon (Safari)
          /<link[^>]*rel=["']mask-icon["'][^>]*href=["']([^"']+)["']/i,
          
          // Fluid icon (Fluid.app)
          /<link[^>]*rel=["']fluid-icon["'][^>]*href=["']([^"']+)["']/i,
          
          // Generic link with .ico or .png extension in href
          /<link[^>]*href=["']([^"']*(?:favicon|icon)[^"']*\.(?:ico|png|jpg|jpeg|svg|gif))["'][^>]*>/i,
        ];
        
        for (const pattern of iconPatterns) {
          const match = html.match(pattern);
          if (match && match[1]) {
            let faviconPath = match[1].trim();
            
            // Skip data URIs
            if (faviconPath.startsWith('data:')) {
              continue;
            }
            
            // Handle relative URLs
            if (faviconPath.startsWith('//')) {
              faviconPath = `${parsedUrl.protocol}${faviconPath}`;
            } else if (faviconPath.startsWith('/')) {
              faviconPath = `${origin}${faviconPath}`;
            } else if (!faviconPath.startsWith('http')) {
              // Relative path without leading slash
              faviconPath = `${origin}/${faviconPath}`;
            }
            
            // Verify the favicon exists
            try {
              const verifyResponse = await fetch(faviconPath, {
                method: 'HEAD',
                signal: AbortSignal.timeout(2000),
              });
              
              if (verifyResponse.ok) {
                // Cache the result
                if (redis) {
                  try {
                    await redis.set(`favicon:${origin}`, faviconPath, { ex: 86400 });
                  } catch {
                    // Cache write failed, but we have the result
                  }
                }
                return faviconPath;
              }
            } catch {
              // This favicon URL failed, continue to next pattern
              continue;
            }
          }
        }
      }
    } catch {
      // HTML parsing failed
    }
    
    // Strategy 4: Custom fallback icon using UI Avatars
    // Generates a nice letter-based avatar from the domain name
    const fallbackIcon = `https://ui-avatars.com/api/?name=${encodeURIComponent(domain)}&size=32&background=0D8ABC&color=fff&bold=true&format=svg`;
    
    // Cache the fallback too (shorter TTL since it's generated)
    if (redis) {
      try {
        await redis.set(`favicon:${origin}`, fallbackIcon, { ex: 3600 }); // 1h cache for fallback
      } catch {
        // Cache write failed
      }
    }
    
    return fallbackIcon;
    
  } catch (error) {
    // Ultimate fallback if everything fails
    try {
      const parsedUrl = new URL(url);
      return `https://ui-avatars.com/api/?name=${encodeURIComponent(parsedUrl.hostname)}&size=32&background=0D8ABC&color=fff&bold=true&format=svg`;
    } catch {
      // Even URL parsing failed, use a generic icon
      return `https://ui-avatars.com/api/?name=?&size=32&background=0D8ABC&color=fff&bold=true&format=svg`;
    }
  }
}



type WordPressModuleResponse = {
  url?: string;
  selected_modules?: string[];
  results?: {
    wordpress?: unknown;
    report?: unknown;
  };
  usage_metrics?: unknown;
};

async function fetchWordPressModule(url: string): Promise<WordPressModuleResponse | null> {
  const endpoint = process.env.WP_ANALYZER_ENDPOINT || "http://localhost:5555/analyze";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, agents: ["wordpress"] }),
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });

    if (!response.ok) return null;
    const data = (await response.json()) as WordPressModuleResponse;
    return data;
  } catch {
    return null;
  }
}

async function getAppUserId(): Promise<number | null> {
  const db = getDb();

  try {
    const appUser = await getUser();
    if (appUser?.id) {
      return appUser.id;
    }
  } catch {
    // ignore
  }

  const clerkUser = await currentUser().catch(() => null);
  if (!clerkUser) {
    return null;
  }

  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.clerkUserId, clerkUser.id))
    .limit(1);

  return row?.id ?? null;
}

async function getConnectedWordPressTelemetry(siteId: string) {
  const userId = await getAppUserId();
  if (!userId) return null;

  const db = getDb();
  const [site] = await db
    .select({
      id: sites.id,
      userId: sites.userId,
      siteUrl: sites.siteUrl,
      tokenHash: sites.tokenHash,
      wordpressConnection: sites.wordpressConnection,
      isConnected: sites.isConnected,
      connectionStatus: sites.connectionStatus,
      lastConnectedAt: sites.lastConnectedAt,
      wpVersion: sites.wpVersion,
      pluginVersion: sites.pluginVersion,
    })
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.userId, userId)))
    .limit(1);

  if (!site) return null;

  const tokenHash =
    site.tokenHash ||
    ((site.wordpressConnection as Partial<WordPressConnection> | null)?.tokenHash ?? null);

  const latestCore = await fetchLatestWordPressCoreRelease();

  let snapshot: WordPressSiteSnapshot | null = null;
  let live = false;

  if (tokenHash && site.isConnected && site.connectionStatus === 'connected') {
    try {
      const client = createWordPressClient({
        siteUrl: site.siteUrl,
        tokenHash,
        timeout: 10000,
      });

      const [status, capabilities, pull] = await Promise.all([
        client.getStatus(),
        client.getCapabilities(),
        client.pull(),
      ]);

      snapshot = buildSnapshot(status, capabilities, pull);
      live = true;
      if (pull.undoneChanges?.length) {
        try {
          await syncWordPressUndos(getDrizzle(), site.id, pull);
        } catch (error) {
          console.warn('[analyze-facts] WordPress undo sync skipped:', error);
        }
      }

      // Connector ≥ 1.6: read-only audit. Optional; a failure only leaves checks unknown.
      if (capabilities.capabilities?.siteAudit) {
        try {
          const auditClient = createWordPressClient({ siteUrl: site.siteUrl, tokenHash, timeout: 15000 });
          const audit = parseWordPressAudit(await auditClient.audit());
          if (audit) snapshot.audit = audit;
        } catch (auditError) {
          console.warn('[analyze-facts] wordpress audit unavailable:', auditError);
        }
      }
      // Persisted by the handler once the health score is known (score history).

      await db
        .update(sites)
        .set({
          wpVersion: snapshot.wpVersion ?? site.wpVersion,
          pluginVersion: snapshot.pluginVersion ?? site.pluginVersion,
          lastConnectedAt: new Date(),
          connectionStatus: 'connected',
          isConnected: true,
          updatedAt: new Date(),
        })
        .where(eq(sites.id, site.id));
    } catch {
      // Fall back to the last persisted snapshot
    }
  }

  if (!snapshot) {
    const [latestSnapshot] = await db
      .select({ snapshot: wordpressSiteSnapshots.snapshot })
      .from(wordpressSiteSnapshots)
      .where(eq(wordpressSiteSnapshots.siteId, site.id))
      .orderBy(desc(wordpressSiteSnapshots.createdAt))
      .limit(1);

    snapshot = (latestSnapshot?.snapshot as WordPressSiteSnapshot | undefined) ?? null;
  }

  // Previous real score for the trend; only meaningful for a fresh (live) snapshot.
  let previousHealth: { previousScore: number; previousAt: string } | null = null;
  if (snapshot && live) {
    try {
      const [previous] = await db
        .select({ snapshot: wordpressSiteSnapshots.snapshot, createdAt: wordpressSiteSnapshots.createdAt })
        .from(wordpressSiteSnapshots)
        .where(
          and(
            eq(wordpressSiteSnapshots.siteId, site.id),
            sql`jsonb_typeof(${wordpressSiteSnapshots.snapshot}->'health'->'overall') = 'number'`,
          ),
        )
        .orderBy(desc(wordpressSiteSnapshots.createdAt))
        .limit(1);
      const score = (previous?.snapshot as WordPressSiteSnapshot | undefined)?.health?.overall;
      if (typeof score === 'number') {
        previousHealth = { previousScore: score, previousAt: previous.createdAt.toISOString() };
      }
    } catch (historyError) {
      console.warn('[analyze-facts] wordpress score history unavailable:', historyError);
    }
  }

  if (!snapshot) {
    return {
      wordpressSiteId: site.id,
      connectionStatus: {
        isConnected: Boolean(site.isConnected),
        connectedAt: site.lastConnectedAt?.toISOString(),
        lastSync: site.lastConnectedAt?.toISOString(),
        pluginVersion: site.pluginVersion ?? undefined,
      },
    };
  }

  return {
    wordpressSiteId: site.id,
    connectionStatus: {
      isConnected: true,
      connectedAt: site.lastConnectedAt?.toISOString() ?? snapshot.inspectedAt,
      lastSync: snapshot.inspectedAt,
      pluginVersion: snapshot.pluginVersion ?? site.pluginVersion ?? undefined,
    },
    wordpressTelemetry: {
      ...buildWordPressTelemetry(snapshot, latestCore.version, latestCore.releaseDate),
      live,
      ...(previousHealth ? { trend: previousHealth } : {}),
    },
    cms: {
      type: 'wordpress',
      wp: {
        version: snapshot.wpVersion ?? site.wpVersion ?? '',
        jsonApi: true,
        xmlrpc: null,
      },
    },
  };
}

/**
 * Store a freshly pulled WordPress snapshot. With a complete pre-scan the
 * health score is stored with it so later scans can show a trend; a partial
 * pre-scan stores the snapshot without a score rather than a skewed one.
 */
async function persistLiveSnapshot(
  connected: Awaited<ReturnType<typeof getConnectedWordPressTelemetry>>,
  enrichedFacts: Record<string, any> | null,
  completeScan: boolean,
) {
  const telemetry = connected?.wordpressTelemetry as { snapshot?: WordPressSiteSnapshot; live?: boolean } | undefined;
  if (!connected?.wordpressSiteId || !telemetry?.snapshot || !telemetry.live) return;

  const snapshot = telemetry.snapshot;
  if (completeScan && enrichedFacts) {
    const { score, findings } = evaluateWordPressHealthFromApiData(enrichedFacts);
    snapshot.health = {
      problems: findings
        .filter((finding) => finding.status === 'fail' || finding.status === 'warn')
        .map((finding) => ({ id: finding.id, severity: finding.severity })),
      overall: score.overall,
      coverage: Math.round(score.coverage * 1000) / 1000,
      categories: Object.fromEntries(
        Object.entries(score.categories).map(([category, value]) => [category, value?.score ?? null]),
      ),
    };
  }

  try {
    await persistWordPressSnapshot(getDb(), connected.wordpressSiteId, snapshot, 'cockpit_enrichment');
  } catch (persistError) {
    console.warn('[analyze-facts] wordpress snapshot persistence skipped:', persistError);
  }
}

function minimalFacts(target: string, hostIP?: string, faviconUrl?: string) {
  try {
    const u = new URL(target);
    const origin = u.origin;
    return {
      inputUrl: target,
      finalUrl: target,
      domain: u.hostname,
      status: 0,
      isHttps: u.protocol === "https:",
      siteLang: null,
      faviconUrl: faviconUrl || `${origin}/favicon.ico`,
      hostIP,
      cms: { type: "unknown" as const },
      meta: { 
        title: "", 
        description: "", 
        titleLen: 0, 
        descriptionLen: 0, 
        robotsMeta: "", 
        hasCanonical: false 
      },
      dom: { 
        h1Count: 0, 
        imgCount: 0, 
        scriptCount: 0, 
        linkCount: 0 
      },
      accessibility: { 
        imgMissingAlt: 0, 
        imgWithoutAltRatio: 0 
      },
      perfHints: { 
        approxHtmlBytes: 0, 
        heavyScriptHint: false, 
        heavyImageHint: false 
      },
      headers: {},
    };
  } catch {
    return {
      inputUrl: target,
      finalUrl: target,
      domain: "",
      status: 0,
      isHttps: false,
      siteLang: null,
      faviconUrl: faviconUrl || null,
      hostIP,
      cms: { type: "unknown" as const },
      meta: { 
        title: "", 
        description: "", 
        titleLen: 0, 
        descriptionLen: 0, 
        robotsMeta: "", 
        hasCanonical: false 
      },
      dom: { 
        h1Count: 0, 
        imgCount: 0, 
        scriptCount: 0, 
        linkCount: 0 
      },
      accessibility: { 
        imgMissingAlt: 0, 
        imgWithoutAltRatio: 0 
      },
      perfHints: { 
        approxHtmlBytes: 0, 
        heavyScriptHint: false, 
        heavyImageHint: false 
      },
      headers: {},
    };
  }
}

export async function GET(req: NextRequest) {
  const urlParam = req.nextUrl.searchParams.get("url") || "";
  const forceWordPress = req.nextUrl.searchParams.get("forceWordPress") === "1";
  const siteId = req.nextUrl.searchParams.get("siteId")?.trim() || "";
  const target = normalizeInput(urlParam);

  if (!(await isPublicUrlResolved(target))) {
    return new Response("Invalid URL", { status: 400 });
  }

  if (ratelimit && !(await isAdminRequest())) {
    const ip = req.headers.get("x-forwarded-for") ?? "anon";
    const { success } = await ratelimit.limit(`facts:${ip}`);
    if (!success) return new Response("Rate limit", { status: 429 });
  }

  // Run all data fetching in parallel for best performance
  const hostIPPromise = getHostIP(target);
  const faviconPromise = getFavicon(target);
  const connectedWordPressPromise = siteId
    ? getConnectedWordPressTelemetry(siteId).catch(() => null)
    : Promise.resolve(null);
  const emailDnsPromise = probeEmailDns(target).catch(() => null);

  try {
    const [facts, hostIP, faviconUrl, connectedWordPress, emailDns] = await Promise.all([
      preScan(target, { validate: isPublicUrlResolved }),
      hostIPPromise,
      faviconPromise,
      connectedWordPressPromise,
      emailDnsPromise,
    ]);

    const wordpressModule = (facts.cms?.type === "wordpress" || forceWordPress)
      ? await fetchWordPressModule(target)
      : null;

    // Merge all data together
    const enrichedFacts = {
      ...facts,
      hostIP,
      // Always use our reliable favicon fetching
      faviconUrl: faviconUrl,
      wordpressModule,
      emailDns,
      ...(connectedWordPress ?? {}),
      cms: connectedWordPress?.cms ?? facts.cms,
      // What the public page itself revealed (generator tag, xmlrpc, users route).
      // Page checks must judge public exposure from this, not from connector telemetry.
      publicCms: facts.cms,
    };

    await persistLiveSnapshot(connectedWordPress, enrichedFacts, true);
    
    return Response.json(enrichedFacts, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    // Preserve connected WordPress telemetry even if the generic pre-scan fails.
    const [hostIP, faviconUrl, connectedWordPress, emailDns] = await Promise.all([
      hostIPPromise,
      faviconPromise,
      connectedWordPressPromise,
      emailDnsPromise,
    ]);
    await persistLiveSnapshot(connectedWordPress, null, false);
    
    const fallbackBase = minimalFacts(target, hostIP, faviconUrl);
    const fallback = {
      ...fallbackBase,
      emailDns,
      ...(connectedWordPress ?? {}),
      cms: connectedWordPress?.cms ?? fallbackBase.cms,
    };

    return Response.json(fallback, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }
}
