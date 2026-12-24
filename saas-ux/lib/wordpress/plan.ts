import { getFixer } from '@/lib/engine/fixers/registry';
import type { FixerActionTemplate, FixerPlanContext } from '@/lib/engine/fixers/types';
import type {
  WordPressActionPlan,
  WordPressActionRisk,
  WordPressCapabilitySummary,
  WordPressPlannedAction,
  WordPressSiteSnapshot,
} from '@/lib/wordpress/types';

export interface RemediationFindingInput {
  id: string;
  actionId?: string;
  title?: string;
  severity?: string;
  category?: string;
  automationLevel?: string;
  safetyLevel?: 'safe' | 'review' | 'sensitive';
}

const CAPABILITY_LABELS: Record<string, string> = {
  securityDisableXmlrpc: 'disable XML-RPC from the connector',
  securityBlockUserEnumeration: 'block user enumeration from the connector',
  securityHeaders: 'send security headers (connector 1.5 or newer)',
  securityDisableFileEditor: 'lock the file editor (connector 1.7 or newer)',
  securityDefaultRole: 'change the default role (connector 1.7 or newer)',
  securityConfigPermissions: 'change wp-config.php permissions (connector 1.7 or newer)',
  databaseCleanup: 'clean up the database (connector 1.7 or newer)',
  autoUpdatesPlugins: 'turn on plugin auto-updates (connector 1.46 or newer)',
  llmsTxt: 'serve llms.txt (connector 1.12 or newer)',
  aiCrawlerRules: 'set AI crawler rules in robots.txt (connector 1.12 or newer)',
  schemaGaps: 'add home-page schema (connector 1.12 or newer)',
  seoMeta: 'write page titles and descriptions (connector 1.12 or newer)',
  socialTags: 'add social sharing tags per page (connector 1.13 or newer)',
  crawlTraps: 'keep crawlers out of internal search and reply links (connector 1.36 or newer)',
  favicon: 'use the site logo as the site icon when none is set (connector 1.44 or newer, WordPress 6.9 or newer)',
  hreflangDefault: 'name a default language version for pages that link language versions (connector 1.43 or newer, WordPress 6.9 or newer)',
  viewport: 'add the mobile viewport tag to pages without one (connector 1.42 or newer, WordPress 6.9 or newer)',
  titleFallback: 'give pages without a title tag one (connector 1.41 or newer, WordPress 6.9 or newer)',
  metaFallback: 'give pages without a description one (connector 1.32 or newer, WordPress 6.9 or newer)',
  conditionalGet: 'let crawlers check for changes (connector 1.29 or newer)',
  pageLanguage: 'give pages without a language the site language (connector 1.27 or newer)',
  schemaRepair: 'repair broken structured data (connector 1.25 or newer)',
  h1Fallback: 'give pages without an H1 a main heading (connector 1.24 or newer)',
  articleSignals: 'state the author and dates on posts and pages (connector 1.23 or newer)',
  sitemap: 'keep the XML sitemap on and name it in robots.txt (connector 1.22 or newer)',
  canonical: 'add canonical tags to pages without one (connector 1.21 or newer)',
  headingFix: 'keep one H1 per page (connector 1.13 or newer)',
};

function makeActionId(finding: RemediationFindingInput): string {
  return finding.actionId?.trim() || finding.id.trim();
}

function inferRisk(finding: RemediationFindingInput): WordPressActionRisk {
  if (finding.safetyLevel === 'sensitive') return 'high';
  if (finding.safetyLevel === 'review') return 'medium';
  return 'low';
}

function buildFallbackAction(finding: RemediationFindingInput): WordPressPlannedAction {
  const risk = inferRisk(finding);
  return {
    id: makeActionId(finding),
    type: 'verify_render',
    title: finding.title?.trim() || 'Review WordPress finding',
    description:
      'This finding has been captured for guided review, but the connected plugin does not yet expose a deterministic auto-apply action for it.',
    risk,
    autoApplyEligible: false,
    requiresApproval: true,
    requiredCapabilities: [],
    verification: {
      kind: 'api',
      expectation: 'Confirm the issue manually or after a future connector capability upgrade.',
      assertions: ['Manual review required'],
    },
    payload: {
      sourceFindingId: finding.id,
      sourceActionId: finding.actionId ?? finding.id,
      reason: 'unsupported_by_connector',
      suggestedAutomationLevel: finding.automationLevel ?? 'manual',
    },
  };
}

function buildAction(
  actionId: string,
  findings: RemediationFindingInput[],
  template: FixerActionTemplate,
  capabilities: WordPressCapabilitySummary
): WordPressPlannedAction {
  const missingCapabilities = template.requiredCapabilities.filter(
    (capability) => !capabilities.raw?.[capability]
  );

  const autoApplyEligible = template.autoApplyEligible && missingCapabilities.length === 0;
  const requiresApproval = template.requiresApproval || missingCapabilities.length > 0;

  const capabilityNote = missingCapabilities.length > 0
    ? ` Missing connector capabilities: ${missingCapabilities
        .map((capability) => CAPABILITY_LABELS[capability] ?? capability)
        .join(', ')}.`
    : '';

  const [first] = findings;
  return {
    id: actionId,
    type: template.type,
    title: template.title,
    description: `${template.description}${capabilityNote}`,
    risk: missingCapabilities.length > 0 ? 'medium' : template.risk,
    autoApplyEligible,
    requiresApproval,
    requiredCapabilities: template.requiredCapabilities,
    verification: template.verification,
    payload: {
      ...template.payload,
      fixerId: actionId,
      sourceFindingId: first.id,
      sourceFindingIds: findings.map((finding) => finding.id),
      sourceActionId: first.actionId ?? first.id,
      sourceTitle: first.title ?? template.title,
      missingCapabilities,
    },
  };
}

/**
 * Group selected findings by fixer: one fixer → one action, even when several
 * findings share it (e.g. four missing security headers). Findings without a
 * registered fixer each become a guided-review action.
 */
function planActions(
  findings: RemediationFindingInput[],
  capabilities: WordPressCapabilitySummary,
  context?: FixerPlanContext
): WordPressPlannedAction[] {
  const groups = new Map<string, RemediationFindingInput[]>();
  for (const finding of findings) {
    const actionId = makeActionId(finding);
    groups.set(actionId, [...(groups.get(actionId) ?? []), finding]);
  }

  const actions: WordPressPlannedAction[] = [];
  for (const [actionId, group] of groups) {
    const template = getFixer(actionId)?.plan(group, context) ?? null;
    if (template) {
      actions.push(buildAction(actionId, group, template, capabilities));
    } else {
      actions.push(...group.map(buildFallbackAction));
    }
  }
  return actions;
}

export function createWordPressActionPlan(params: {
  siteId: string;
  source?: WordPressActionPlan['source'];
  objective?: string;
  findings: RemediationFindingInput[];
  snapshot?: Pick<WordPressSiteSnapshot, 'builder'> | null;
  capabilities: WordPressCapabilitySummary;
  /** Crawl and SEO setup, for fixers that build their change from the site (GEO). */
  context?: FixerPlanContext;
}): WordPressActionPlan {
  const actions = planActions(params.findings, params.capabilities, params.context);

  return {
    siteId: params.siteId,
    source: params.source ?? 'system',
    objective:
      params.objective ??
      `Address ${params.findings.length} selected WordPress finding(s) with typed, rollback-aware actions.`,
    builder: params.snapshot?.builder ?? 'unknown',
    actions,
  };
}
