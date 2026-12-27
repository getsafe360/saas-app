// app/api/sites/[id]/csp/enforce/route.ts
//
// POST { allow: string[] }: switches the tested policy on (the owner's "Switch on" button; the
// automatic switch-on after a clean test runs the same code from the daily job).

import { NextRequest, NextResponse } from 'next/server';
import { enforceTestedPolicy } from '@/lib/security/csp/enforce-run';
import { loadOwnedSite } from '@/lib/wordpress/site-access';

export const maxDuration = 60;

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await props.params;
  const access = await loadOwnedSite(siteId, { requireConnection: true });
  if ('error' in access) return access.error;
  const { site } = access;
  const tokenHash = access.tokenHash as string;

  const body = (await request.json().catch(() => ({}))) as { allow?: unknown };
  const allow = Array.isArray(body.allow) ? body.allow.filter((key): key is string => typeof key === 'string').slice(0, 200) : [];

  const outcome = await enforceTestedPolicy({ siteId, siteUrl: site.siteUrl, tokenHash, allow });
  if (outcome.ok) {
    return NextResponse.json({ success: true, policy: outcome.policy, runId: outcome.runId, visible: outcome.visible });
  }
  return NextResponse.json(
    {
      success: false,
      error: outcome.error,
      ...(outcome.error === 'AWAITING_APPROVAL' ? { runId: outcome.runId ?? null } : {}),
      ...(outcome.error === 'CONNECTOR_FAILED' ? { message: outcome.message ?? null } : {}),
    },
    { status: outcome.status },
  );
}
