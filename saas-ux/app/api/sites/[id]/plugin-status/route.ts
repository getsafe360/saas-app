// app/api/sites/[id]/plugin-status/route.ts
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { sites } from "@/lib/db/schema/sites/sites";
import { requireSiteOwner } from "@/lib/auth/site-access";
import { probePluginWithDeadline } from "@/lib/wordpress/plugin-probe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

/**
 * GET /api/sites/[id]/plugin-status
 *
 * Does the GetSafe 360 AI plugin answer on this site right now? Lets the connect step tell
 * "install the plugin" from "enter the code", and move on by itself once the plugin is active.
 * Only the owner can ask (this server calls out to the site).
 */
export async function GET(_request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;

  const access = await requireSiteOwner(id);
  if (!access.ok) return access.response;

  const [site] = await db.select({ siteUrl: sites.siteUrl }).from(sites).where(eq(sites.id, id)).limit(1);
  if (!site) return NextResponse.json({ error: "Site not found → Reload the page" }, { status: 404 });

  const probe = await probePluginWithDeadline(site.siteUrl, 6000);
  return NextResponse.json(
    { detected: probe.detected, version: probe.version },
    { headers: { "cache-control": "no-store" } },
  );
}
