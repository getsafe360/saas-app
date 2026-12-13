// lib/optimization/loops/runner.ts
// Generic category loop runner — 3-tier verification model:
//   Tier 1 (every iteration): verify fix via HTML fetch + snippet check + HTTP 200
//   Tier 2 (every iteration): lightweight category-only rescore from fetched HTML
//   Tier 3 (end of loop): enqueue full site scan to refresh all cockpit scores

import { and, eq, desc } from 'drizzle-orm';
import { list } from '@vercel/blob';
import { randomUUID } from 'crypto';
import { getDb } from '@/lib/db/drizzle';
import {
  optimizationLoops,
  optimizationLoopIterations,
  appliedFixes,
  scanSummaries,
  scanJobs,
} from '@/lib/db/schema';
import type { LoopStatus, LoopStopReason, OptimizationMode } from '@/lib/db/schema';
import type { FixPlan, RunLoopInput, SiteSnapshot } from './types';
import { wordpressActionRuns } from '@/lib/db/schema/wordpress/agent';
import { getCategoryScore } from './scoring';
import { selectNextSeoIssue } from './categories/seoLoop';
import { evaluateFixSafety } from '../fixes/fixPolicies';
import { applyFix } from '../fixes/applyFix';
import { verifyFix } from '../fixes/verifyFix';
import { rollbackFix } from '../fixes/rollbackFix';
import { rescoreCategory } from './rescoring';
import { collectH1Css } from '@/lib/seo/heading-style';

// ── DB helpers ────────────────────────────────────────────────────────────────

async function setLoopStatus(loopId: string, status: LoopStatus) {
  const db = getDb();
  await db
    .update(optimizationLoops)
    .set({ status, updatedAt: new Date() })
    .where(eq(optimizationLoops.id, loopId));
}

async function setLoopScore(loopId: string, score: number) {
  const db = getDb();
  await db
    .update(optimizationLoops)
    .set({ currentScore: score, updatedAt: new Date() })
    .where(eq(optimizationLoops.id, loopId));
}

async function completeLoop(
  loopId: string,
  stopReason: LoopStopReason,
  finalScore?: number,
) {
  const db = getDb();
  await db
    .update(optimizationLoops)
    .set({
      status: stopReason === 'goal_reached' ? 'completed' : 'stopped',
      stopReason,
      currentScore: finalScore,
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(optimizationLoops.id, loopId));
}

async function recordIteration(params: {
  loopId: string;
  iterationNumber: number;
  issueId: string;
  issueTitle: string;
  issueSeverity: string;
  fixType: string;
  fixPayload: unknown;
  scoreBefore: number;
  scoreAfter: number | null;
  status: string;
  verificationResult: unknown;
  errorMessage?: string;
  completedAt?: Date;
}) {
  const db = getDb();
  const [iter] = await db
    .insert(optimizationLoopIterations)
    .values({
      loopId: params.loopId,
      iterationNumber: params.iterationNumber,
      issueId: params.issueId,
      issueTitle: params.issueTitle,
      issueSeverity: params.issueSeverity,
      fixType: params.fixType,
      fixPayload: params.fixPayload as any,
      scoreBefore: params.scoreBefore,
      scoreAfter: params.scoreAfter,
      status: params.status as any,
      verificationResult: params.verificationResult as any,
      errorMessage: params.errorMessage ?? null,
      completedAt: params.completedAt ?? new Date(),
    })
    .returning({ id: optimizationLoopIterations.id });

  return iter?.id;
}

async function recordAppliedFix(params: {
  siteId: string;
  loopId: string;
  iterationId: string | undefined;
  category: string;
  fixType: string;
  fixId: string;
  target: string;
  payload: unknown;
  connectorResponse: unknown;
  rollbackPayload?: unknown;
}) {
  const db = getDb();
  await db.insert(appliedFixes).values({
    siteId: params.siteId,
    loopId: params.loopId,
    iterationId: params.iterationId ?? null,
    category: params.category,
    fixType: params.fixType,
    fixId: params.fixId,
    target: params.target,
    payload: params.payload as any,
    connectorResponse: params.connectorResponse as any,
    rollbackPayload: params.rollbackPayload as any ?? null,
    status: 'applied',
  });
}

/** Fixer ids of the loop's connector actions, as the remediation flow names them. */
const FIXER_BY_ACTION: Record<string, string> = {
  set_social_tags: 'seo-social-tags',
  set_heading_fix: 'seo-single-h1',
  set_page_schema: 'seo-page-schema',
};

async function recordConnectorRun(siteId: string, fixPlan: FixPlan, verified: boolean) {
  const action = fixPlan.connectorAction;
  if (!action) return;
  const rollback = fixPlan.rollbackPayload?.action === 'connector_action' ? fixPlan.rollbackPayload.request : null;
  await getDb().insert(wordpressActionRuns).values({
    siteId,
    actionId: FIXER_BY_ACTION[action.type] ?? fixPlan.fixId,
    actionType: action.type,
    title: fixPlan.title,
    status: 'applied',
    risk: fixPlan.risk ?? 'low',
    autoApplied: true,
    requiresApproval: false,
    inputPayload: { planAction: { type: action.type, payload: { ...action.payload, sourceFindingIds: [fixPlan.issueId] } }, findingId: fixPlan.issueId, source: 'optimization-loop' },
    resultPayload: { message: fixPlan.summary },
    rollbackPayload: rollback,
    verificationOk: verified,
    startedAt: new Date(),
    completedAt: new Date(),
  });
}

async function incrementIteration(loopId: string, n: number) {
  const db = getDb();
  await db
    .update(optimizationLoops)
    .set({ currentIteration: n, updatedAt: new Date() })
    .where(eq(optimizationLoops.id, loopId));
}

// ── Issue selector router ─────────────────────────────────────────────────────

function selectNextIssue(category: string, snapshot: SiteSnapshot, attempted: string[]) {
  if (category === 'seo') {
    return selectNextSeoIssue(snapshot, attempted);
  }
  // Other categories not yet implemented — return null to stop loop safely
  return null;
}

// ── Main runner ───────────────────────────────────────────────────────────────

export async function runCategoryLoop(input: RunLoopInput): Promise<{ stopReason: LoopStopReason }> {
  const { loopId, siteId, siteUrl, siteToken, category, goalScore, maxIterations, mode, snapshot } = input;

  const attemptedIssueIds: string[] = [];
  let currentScore = getCategoryScore(snapshot, category);
  let iteration = 0;

  // Persist starting score
  const db = getDb();
  await db
    .update(optimizationLoops)
    .set({ startingScore: currentScore, currentScore, status: 'running', updatedAt: new Date() })
    .where(eq(optimizationLoops.id, loopId));

  if (currentScore >= goalScore) {
    await completeLoop(loopId, 'goal_reached', currentScore);
    return { stopReason: 'goal_reached' };
  }

  while (iteration < maxIterations) {
    // Check for external cancellation before each iteration
    const [current] = await getDb()
      .select({ status: optimizationLoops.status })
      .from(optimizationLoops)
      .where(eq(optimizationLoops.id, loopId))
      .limit(1);
    if (current?.status === 'stopped') {
      return { stopReason: 'user_cancelled' };
    }

    await setLoopStatus(loopId, 'analyzing');

    const next = selectNextIssue(category, snapshot, attemptedIssueIds);

    if (!next) {
      if (iteration > 0) await enqueueTier3Scan(siteId);
      await completeLoop(loopId, 'no_safe_fixes_available', currentScore);
      return { stopReason: 'no_safe_fixes_available' };
    }

    const { issue, fixPlan } = next;
    attemptedIssueIds.push(issue.id);
    iteration++;
    await incrementIteration(loopId, iteration);
    await setLoopStatus(loopId, 'planning_fix');

    // The single-H1 fix keeps the demoted headings' look with the theme's own H1 rules: read them
    // first. Rules copied → low risk; without them the layout may change, so it waits for approval.
    if (fixPlan.measureHeadingStyle && fixPlan.connectorAction) {
      const collected = await collectH1Css(siteUrl).catch(() => null);
      fixPlan.connectorAction.payload = { ...fixPlan.connectorAction.payload, css: collected?.css ?? '' };
      fixPlan.risk = collected && collected.themeRules > 0 ? 'low' : 'medium';
    }

    // Safety check
    const safety = evaluateFixSafety(fixPlan, mode);

    if (!safety.allowed) {
      // Record as skipped iteration
      await recordIteration({
        loopId,
        iterationNumber: iteration,
        issueId: issue.id,
        issueTitle: issue.title,
        issueSeverity: issue.severity,
        fixType: fixPlan.fixType,
        fixPayload: fixPlan,
        scoreBefore: currentScore,
        scoreAfter: null,
        status: 'skipped',
        verificationResult: { reason: safety.reason, requiresApproval: safety.requiresApproval },
      });
      continue;
    }

    await setLoopStatus(loopId, 'applying_fix');

    // Apply fix
    const applyResult = await applyFix({ siteUrl, siteToken, fixPlan });

    if (!applyResult.success && applyResult.awaitingApproval) {
      // Not a failure: the change waits in WordPress for an administrator, so there is nothing to verify or undo yet.
      await recordIteration({
        loopId,
        iterationNumber: iteration,
        issueId: issue.id,
        issueTitle: issue.title,
        issueSeverity: issue.severity,
        fixType: fixPlan.fixType,
        fixPayload: fixPlan,
        scoreBefore: currentScore,
        scoreAfter: null,
        status: 'skipped',
        verificationResult: { awaitingApproval: true },
        errorMessage: applyResult.error,
      });
      continue;
    }

    if (!applyResult.success) {
      await recordIteration({
        loopId,
        iterationNumber: iteration,
        issueId: issue.id,
        issueTitle: issue.title,
        issueSeverity: issue.severity,
        fixType: fixPlan.fixType,
        fixPayload: fixPlan,
        scoreBefore: currentScore,
        scoreAfter: null,
        status: 'failed',
        verificationResult: null,
        errorMessage: applyResult.error,
      });

      if (applyResult.error?.includes('connector') || applyResult.error?.includes('TIMEOUT')) {
        await completeLoop(loopId, 'connector_unavailable', currentScore);
        return { stopReason: 'connector_unavailable' };
      }

      continue;
    }

    await setLoopStatus(loopId, 'verifying');

    // Verify fix
    const verification = await verifyFix({ siteUrl, fixPlan, applyResult });

    if (!verification.passed) {
      // Attempt rollback
      await rollbackFix({ siteUrl, siteToken, fixPlan });

      const iterId = await recordIteration({
        loopId,
        iterationNumber: iteration,
        issueId: issue.id,
        issueTitle: issue.title,
        issueSeverity: issue.severity,
        fixType: fixPlan.fixType,
        fixPayload: fixPlan,
        scoreBefore: currentScore,
        scoreAfter: null,
        status: 'rolled_back',
        verificationResult: verification,
        errorMessage: verification.reason,
      });

      await completeLoop(loopId, 'verification_failed', currentScore);
      return { stopReason: 'verification_failed' };
    }

    await setLoopStatus(loopId, 'rescoring');

    // ── Tier 2: lightweight category-only rescore from verification HTML ──────
    // Reuses the HTML already fetched during Tier 1 verification (no extra network call).
    const tier2Score = await rescoreCategory(siteUrl, category, verification.pageHtml);
    const newScore = tier2Score ?? currentScore;

    // Fix applied and verified — record it with the Tier 2 score
    const iterId = await recordIteration({
      loopId,
      iterationNumber: iteration,
      issueId: issue.id,
      issueTitle: issue.title,
      issueSeverity: issue.severity,
      fixType: fixPlan.fixType,
      fixPayload: fixPlan,
      scoreBefore: currentScore,
      scoreAfter: newScore,
      status: 'completed',
      verificationResult: verification,
    });

    await recordAppliedFix({
      siteId,
      loopId,
      iterationId: iterId,
      category,
      fixType: fixPlan.fixType,
      fixId: fixPlan.connectorFix.id,
      target: siteUrl,
      payload: fixPlan.connectorFix,
      connectorResponse: applyResult.connectorResponse,
      rollbackPayload: fixPlan.rollbackPayload,
    });

    // Connector actions are also logged where Applied changes and client reports read them,
    // so the user can undo them from the dashboard like any other fix.
    if (fixPlan.fixType === 'connector_action') {
      await recordConnectorRun(siteId, fixPlan, verification.passed).catch(() => undefined);
    }

    // Regression guard (only when Tier 2 produced a real score)
    if (tier2Score !== null && tier2Score < currentScore && input.stopOnRegression) {
      await rollbackFix({ siteUrl, siteToken, fixPlan });
      await completeLoop(loopId, 'score_regressed', currentScore);
      return { stopReason: 'score_regressed' };
    }

    currentScore = newScore;
    await setLoopScore(loopId, currentScore);

    if (currentScore >= goalScore) {
      await enqueueTier3Scan(siteId);
      await completeLoop(loopId, 'goal_reached', currentScore);
      return { stopReason: 'goal_reached' };
    }
  }

  // ── Tier 3: enqueue full site scan at end of loop ─────────────────────────
  await enqueueTier3Scan(siteId);
  await completeLoop(loopId, 'max_iterations_reached', currentScore);
  return { stopReason: 'max_iterations_reached' };
}

// ── Tier 3: full site scan ────────────────────────────────────────────────────

async function enqueueTier3Scan(siteId: string): Promise<void> {
  const db = getDb();
  try {
    await db.insert(scanJobs).values({
      id: randomUUID(),
      siteId,
      status: 'queued',
      categories: 'seo,performance,accessibility,security',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  } catch (err) {
    // Non-fatal — the loop completed successfully even if we can't enqueue the scan
    console.error('[optimization-loop] Failed to enqueue Tier 3 scan:', err);
  }
}

// ── Snapshot builder ──────────────────────────────────────────────────────────

/** Scores and findings from the site's latest finished scan report in Blob, or null if none. */
async function loadLatestReportInputs(
  siteId: string,
): Promise<{ scores: Record<string, number>; findings: unknown[] } | null> {
  const db = getDb();
  const [job] = await db
    .select()
    .from(scanJobs)
    .where(and(eq(scanJobs.siteId, siteId), eq(scanJobs.status, 'done')))
    .orderBy(desc(scanJobs.updatedAt))
    .limit(1);
  if (!job) return null;

  try {
    const key = job.reportBlobKey || `scan-results/${job.id}.json`;
    const { blobs } = await list({ prefix: key });
    const match = blobs.find((b) => b.pathname === key) || blobs[0];
    if (!match) return null;

    const res = await fetch(match.url, { cache: 'no-store' });
    const json = (await res.json().catch(() => null)) as {
      report?: { issues?: Array<Record<string, unknown>>; summary?: { categoryScores?: Record<string, number> } };
    } | null;
    const report = json?.report;
    if (!report) return null;

    return {
      // Unrequested categories get a perfect score from an empty issue list, so keep
      // only the ones this job actually scanned.
      scores: Object.fromEntries(
        Object.entries(report.summary?.categoryScores ?? {}).filter(
          ([category]) => !job.categories || job.categories.split(',').includes(category),
        ),
      ),
      // A scan report lists only what failed, so every entry is an open finding.
      findings: (report.issues ?? []).map((issue) => ({
        id: issue.id,
        category: issue.category,
        title: issue.title,
        severity: issue.severity,
        passed: false,
      })),
    };
  } catch {
    return null;
  }
}

export async function buildSnapshotForSite(siteId: string, siteUrl: string): Promise<SiteSnapshot | null> {
  const db = getDb();

  const [summary] = await db
    .select()
    .from(scanSummaries)
    .where(eq(scanSummaries.siteId, siteId))
    .orderBy(desc(scanSummaries.createdAt))
    .limit(1);

  // Scans run from the cockpit save their report to Blob, not to scan_summaries.
  const fromReport = summary ? null : await loadLatestReportInputs(siteId);
  if (!summary && !fromReport) return null;

  const scores = summary ? ((summary.scores as Record<string, number>) ?? {}) : fromReport!.scores;
  const findings = summary ? ((summary.findings as unknown[]) ?? []) : fromReport!.findings;

  const { extractSeoFacts } = await import('./categories/seoLoop');
  const seoFacts = extractSeoFacts(siteUrl, scores, findings);

  // Best-effort: extract org name from og:site_name if in raw findings
  if (!seoFacts.orgName) {
    for (const f of findings) {
      const finding = f as Record<string, unknown>;
      if (
        (String(finding.id ?? '').includes('og-site-name') || String(finding.id ?? '').includes('site_name')) &&
        finding.content
      ) {
        seoFacts.orgName = String(finding.content);
        break;
      }
    }
  }

  return {
    siteId,
    siteUrl,
    scores,
    // A scan report only lists failures, so it cannot tell us what the page already has.
    seoFactsVerified: !!summary,
    seoFacts,
    findings: findings as SiteSnapshot['findings'],
  };
}
