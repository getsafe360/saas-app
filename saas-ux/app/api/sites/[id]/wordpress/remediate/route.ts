import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { getDrizzle } from '@/lib/db/postgres';
import { sites } from '@/lib/db/schema/sites/sites';
import { changeItems, changeSets } from '@/lib/db/schema/copilot/changes';
import { users } from '@/lib/db/schema/auth/users';
import { aiAnalysisJobs, aiRepairActions } from '@/lib/db/schema/ai/analysis';
import { wordpressActionRuns, wordpressVerifications } from '@/lib/db/schema/wordpress/agent';
import { publishEvent } from '@/lib/cockpit/event-bus';
import { createWordPressClient } from '@/lib/wordpress/client';
import { createWordPressActionPlan, type RemediationFindingInput } from '@/lib/wordpress/plan';
import { executeWordPressActionPlan } from '@/lib/wordpress/actions';
import { toRemediationItems } from '@/lib/wordpress/remediation-result';
import { loadCrawl } from '@/lib/seo/store';
import { collectH1Css } from '@/lib/seo/heading-style';
import { SINGLE_H1_FIXER_ID } from '@/lib/engine/fixers/wordpress/seo-page';
import type {
  WordPressCapabilitySummary,
  WordPressDetailedVerificationResult,
  WordPressSiteSnapshot,
} from '@/lib/wordpress/types';

type PersistedExecutionResult = {
  findingId: string;
  actionId: string;
  title: string;
  status: 'applied' | 'skipped' | 'failed';
  applied: boolean;
  autoApplied: boolean;
  message: string;
  skippedBySafeMode: boolean;
  requiresApproval: boolean;
  awaitingApproval?: boolean;
  verification?: WordPressDetailedVerificationResult;
  connectorResult?: unknown;
  rollback?: unknown;
};

function normalizeCapabilities(raw: Record<string, boolean>): WordPressCapabilitySummary {
  return {
    read: true,
    write: Object.values(raw).some(Boolean),
    themeFiles: Boolean(raw.optionUpdate),
    mediaUpload: Boolean(raw.mediaAltUpdate),
    pageUpdate: Boolean(raw.headSnippetInjection || raw.jsonLdInjection || raw.metaTagInjection),
    rollback: Boolean(raw.rollback || raw.snippetDelete),
    raw,
  };
}

function inferBuilderFromPull(pull: { plugins?: string[]; theme?: string }): WordPressSiteSnapshot['builder'] {
  const theme = (pull.theme ?? '').toLowerCase();
  const plugins = (pull.plugins ?? []).map((plugin) => plugin.toLowerCase());

  if (theme.includes('divi') || plugins.some((plugin) => plugin.includes('divi') || plugin.includes('et-core-plugin'))) {
    return 'divi';
  }
  if (plugins.some((plugin) => plugin.includes('elementor'))) {
    return 'elementor';
  }
  if (plugins.some((plugin) => plugin.includes('bricks'))) {
    return 'bricks';
  }
  if (plugins.some((plugin) => plugin.includes('beaver-builder'))) {
    return 'beaver';
  }
  if (plugins.some((plugin) => plugin.includes('oxygen'))) {
    return 'oxygen';
  }
  if (plugins.some((plugin) => plugin.includes('gutenberg'))) {
    return 'gutenberg';
  }

  return 'unknown';
}

// Plugin updates run one after another on the site and can take a while.
export const maxDuration = 300;

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ id: string }> },
) {
  const { id: siteId } = await props.params;
  const { userId } = await auth();

  if (!userId) {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const findings: RemediationFindingInput[] = Array.isArray(body?.findings) ? body.findings : [];
  const safeMode = body?.safeMode !== false;
  const locale = typeof body?.locale === 'string' ? body.locale : 'en';

  if (findings.length === 0) {
    return NextResponse.json({ success: false, error: 'NO_FINDINGS_SELECTED' }, { status: 400 });
  }

  publishEvent(siteId, {
    type: 'repair',
    state: 'repairing',
    message: 'Planning WordPress remediation actions',
    platform: 'wordpress',
  });

  const db = getDrizzle();

  const [dbUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.clerkUserId, userId))
    .limit(1);

  const [site] = await db
    .select({
      id: sites.id,
      userId: sites.userId,
      siteUrl: sites.siteUrl,
      tokenHash: sites.tokenHash,
      wordpressConnection: sites.wordpressConnection,
      isConnected: sites.isConnected,
      connectionStatus: sites.connectionStatus,
    })
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);

  if (!site) {
    return NextResponse.json({ success: false, error: 'SITE_NOT_FOUND' }, { status: 404 });
  }

  // Fail closed: without a matching user row we cannot prove ownership.
  if (!dbUser || site.userId !== dbUser.id) {
    return NextResponse.json({ success: false, error: 'FORBIDDEN' }, { status: 403 });
  }

  const tokenHash =
    site.tokenHash ||
    ((site.wordpressConnection as { tokenHash?: string } | null)?.tokenHash ?? null);

  if (!tokenHash || !site.isConnected || site.connectionStatus !== 'connected') {
    return NextResponse.json(
      { success: false, error: 'WORDPRESS_NOT_CONNECTED' },
      { status: 422 },
    );
  }

  const allowedFindings = safeMode
    ? findings.filter((finding) => finding.safetyLevel !== 'sensitive')
    : findings;
  const safeModeSkipped = safeMode
    ? findings.filter((finding) => finding.safetyLevel === 'sensitive')
    : [];

  const client = createWordPressClient({
    siteUrl: site.siteUrl,
    tokenHash,
    timeout: 10000,
  });

  const [capabilitiesResponse, pull] = await Promise.all([
    client.getCapabilities(),
    client.pull(),
  ]);

  const capabilities = normalizeCapabilities(capabilitiesResponse.capabilities ?? {});
  // GEO fixes build their change from the latest crawl (llms.txt, robots.txt) and the site's SEO setup.
  const needsCrawl = allowedFindings.some((finding) => (finding.actionId ?? finding.id).startsWith('geo-'));
  // The single-H1 fix keeps the look of the headings it demotes: measure it in a browser first.
  const needsHeadingStyle = allowedFindings.some((finding) => (finding.actionId ?? finding.id) === SINGLE_H1_FIXER_ID);
  const [crawl, headingCss] = await Promise.all([
    needsCrawl ? loadCrawl(siteId).catch(() => null) : Promise.resolve(null),
    needsHeadingStyle ? collectH1Css(site.siteUrl).catch(() => null) : Promise.resolve(null),
  ]);
  const plan = createWordPressActionPlan({
    siteId,
    source: 'system',
    objective: `Remediate ${allowedFindings.length} selected WordPress finding(s) with low-risk auto-apply where supported.`,
    findings: allowedFindings,
    snapshot: {
      builder: inferBuilderFromPull(pull),
    },
    capabilities,
    context: { crawl, seo: pull.seo ?? null, headingCss, siteUrl: site.siteUrl },
  });

  const runIds = new Map(plan.actions.map((action) => [action.id, randomUUID()]));
  const actionResults = await executeWordPressActionPlan({
    siteUrl: site.siteUrl,
    tokenHash,
    plan,
    runIds,
  });

  const skippedBySafeModeResults: PersistedExecutionResult[] = safeModeSkipped.map((finding) => ({
    findingId: finding.id,
    actionId: finding.actionId ?? finding.id,
    title: finding.title ?? finding.id,
    status: 'skipped',
    applied: false,
    autoApplied: false,
    message: `Skipped ${finding.title ?? finding.id} because safe mode blocks sensitive changes.`,
    skippedBySafeMode: true,
    requiresApproval: true,
  }));

  const executionResults: PersistedExecutionResult[] = [
    ...actionResults.map((result): PersistedExecutionResult => {
      const persistedStatus: PersistedExecutionResult['status'] =
        result.status === 'applied' || result.status === 'failed' ? result.status : 'skipped';

      return {
        findingId:
          (plan.actions.find((action) => action.id === result.actionId)?.payload.sourceFindingId as string | undefined) ??
          result.actionId,
        actionId: result.actionId,
        title: result.title,
        status: persistedStatus,
        applied: result.applied,
        autoApplied: result.autoApplied,
        message: result.message,
        skippedBySafeMode: false,
        requiresApproval: result.requiresApproval,
        awaitingApproval: result.awaitingApproval === true,
        verification: result.verification,
        connectorResult: result.connectorResult,
        rollback: result.rollback,
      };
    }),
    ...skippedBySafeModeResults,
  ];

  let changeSetId: string | undefined;
  let analysisJobId: string | undefined;
  let auditLogged = false;
  let auditError: string | undefined;
  let aiTrackingError: string | undefined;
  let wordpressPersistenceError: string | undefined;
  let runIdByActionId = new Map<string, string>();

  try {
    const [analysisJob] = await db
      .insert(aiAnalysisJobs)
      .values({
        siteId,
        userId: dbUser?.id,
        status: 'completed',
        selectedModules: { wordpress: true, remediation: true },
        locale,
        analysisDepth: 'balanced',
        safeMode,
        issuesFound: findings.length,
        repairableIssues: executionResults.filter((result) => result.status === 'applied').length,
        startedAt: new Date(),
        completedAt: new Date(),
      })
      .returning({ id: aiAnalysisJobs.id });

    analysisJobId = analysisJob?.id;

    if (analysisJobId) {
      const repairActionValues = executionResults.map((result) => {
        const persistedStatus: 'completed' | 'failed' | 'skipped' =
          result.status === 'applied'
            ? 'completed'
            : result.status === 'failed'
              ? 'failed'
              : 'skipped';

        return {
          analysisJobId,
          siteId,
          issueId: result.findingId,
          actionId: result.actionId,
          title: result.title,
          category: 'wordpress',
          severity: findings.find((finding) => finding.id === result.findingId)?.severity,
          status: persistedStatus,
          repairMethod: result.autoApplied ? 'connector-action-gateway' : 'manual-review',
          changes: {
            safeMode,
            locale,
            planActionId: result.actionId,
            applied: result.applied,
            requiresApproval: result.requiresApproval,
          },
          executedAt: new Date(),
          safeModeSkipped: result.skippedBySafeMode,
          reportIncluded: true,
        };
      });

      await db.insert(aiRepairActions).values(repairActionValues);
    }
  } catch (error: any) {
    aiTrackingError = String(error?.message ?? error ?? 'Unknown AI tracking error');
    console.warn('[wordpress/remediate] ai tracking skipped:', aiTrackingError);
  }

  try {
    const [changeSet] = await db
      .insert(changeSets)
      .values({
        siteId,
        title: 'WordPress Typed Remediation',
        description: `Processed ${executionResults.length} WordPress remediation action(s) through the mutation planner/runner.`,
        status: executionResults.some((result) => result.status === 'failed') ? 'applied' : 'applied',
        createdByUserId: dbUser?.id,
      })
      .returning({ id: changeSets.id });

    changeSetId = changeSet?.id;

    if (changeSetId) {
      const persistedChangeSetId = changeSetId;
      const changeItemValues = executionResults.map((result) => ({
        changeSetId: persistedChangeSetId,
          op: 'remediate',
          path: `wordpress/${result.actionId}`,
          oldValue: { status: 'planned' },
          newValue: {
            status: result.status,
            applied: result.applied,
            requiresApproval: result.requiresApproval,
            verification: result.verification ?? null,
          },
      }));
      await db.insert(changeItems).values(changeItemValues);
      auditLogged = true;
    }
  } catch (error: any) {
    auditError = String(error?.message ?? error ?? 'Unknown remediation backend error');
    console.warn('[wordpress/remediate] backend audit skipped:', auditError);
  }

  try {
    const plannedActionById = new Map(plan.actions.map((action) => [action.id, action]));
    const runValues = executionResults.map((result) => {
      const planned = plannedActionById.get(result.actionId);
      return {
        siteId,
        changeSetId: changeSetId ?? null,
        id: result.skippedBySafeMode ? undefined : runIds.get(result.actionId),
        actionId: result.actionId,
        actionType: planned?.type ?? 'verify_render',
        title: result.title,
        status: result.status,
        risk: planned?.risk ?? null,
        autoApplied: result.autoApplied,
        requiresApproval: result.requiresApproval,
        inputPayload: {
          planAction: planned ?? null,
          findingId: result.findingId,
        },
        resultPayload: {
          message: result.message,
          connectorResult: result.connectorResult ?? null,
        },
        rollbackPayload: result.rollback ?? null,
        verificationOk: result.verification?.success ?? null,
        startedAt: new Date(),
        completedAt: new Date(),
      };
    });

    const insertedRuns = await db
      .insert(wordpressActionRuns)
      .values(runValues)
      .returning({ id: wordpressActionRuns.id, actionId: wordpressActionRuns.actionId });

    runIdByActionId = new Map(insertedRuns.map((row) => [row.actionId, row.id]));
    const verificationValues = executionResults
      .filter((result) => result.verification)
      .map((result) => ({
        actionRunId: runIdByActionId.get(result.actionId)!,
        siteId,
        ok: result.verification?.success ?? false,
        checks: result.verification?.checks ?? [],
        domSummary: result.verification?.message ?? null,
        screenshotUrl: result.verification?.screenshotUrl ?? null,
        resultPayload: result.verification ?? null,
      }))
      .filter((value) => Boolean(value.actionRunId));

    if (verificationValues.length > 0) {
      await db.insert(wordpressVerifications).values(verificationValues);
    }
  } catch (error: any) {
    wordpressPersistenceError = String(error?.message ?? error ?? 'Unknown WordPress persistence error');
    console.warn('[wordpress/remediate] wordpress persistence skipped:', wordpressPersistenceError);
  }

  for (const result of executionResults) {
    publishEvent(siteId, {
      type: 'repair',
      state: result.status === 'failed' ? 'repairing' : 'repairing',
      message: result.message,
      platform: 'wordpress',
    });
  }

  publishEvent(siteId, {
    type: 'repair',
    state: 'repaired',
    message: `${executionResults.filter((result) => result.applied).length} WordPress action(s) applied, ${executionResults.filter((result) => result.status === 'skipped' && !result.awaitingApproval).length} deferred, ${executionResults.filter((result) => result.awaitingApproval).length} waiting for approval in WordPress.`,
    platform: 'wordpress',
  });

  return NextResponse.json({
    success: true,
    siteId,
    safeMode,
    locale,
    plan,
    capabilities: capabilities.raw,
    analysisJobId,
    changeSetId,
    auditLogged,
    ...(auditError ? { auditError } : {}),
    ...(aiTrackingError ? { aiTrackingError } : {}),
    ...(wordpressPersistenceError ? { wordpressPersistenceError } : {}),
    summary: {
      requested: findings.length,
      autoApplied: executionResults.filter((result) => result.applied).length,
      deferred: executionResults.filter((result) => result.status === 'skipped' && !result.awaitingApproval).length,
      awaitingApproval: executionResults.filter((result) => result.awaitingApproval).length,
      failed: executionResults.filter((result) => result.status === 'failed').length,
    },
    executed: executionResults,
    items: toRemediationItems(executionResults, plan, runIdByActionId),
  });
}
