// lib/engine/fixers/catalog.ts
//
// Which fixers can run automatically, without importing their implementations.
// The checklist runs in the browser, so it reads this list instead of the
// registry (which pulls in the connector client). registry.test.ts keeps the
// two in sync.

import type { FixAutomation } from '../contracts';

export const AUTOMATIC_FIXER_IDS: ReadonlySet<string> = new Set([
  'wordpress-block-user-enumeration',
  'wordpress-disable-xmlrpc',
  'security-headers',
  // Connector 1.7
  'wordpress-disable-file-edit',
  'wordpress-fix-default-role',
  'wordpress-tighten-config-permissions',
  'wordpress-clean-transients',
  'wordpress-limit-revisions',
  // Connector 1.46
  'wordpress-enable-plugin-auto-updates',
  // Connector 1.12
  'geo-llms-txt',
  'geo-ai-search-access',
  'geo-site-schema',
  // Connector 1.13
  'seo-social-tags',
  'seo-single-h1',
  // Connector 1.15
  'seo-page-schema',
  // Connector 1.21
  'seo-canonical',
  // Connector 1.22
  'seo-sitemap',
  // Connector 1.23
  'seo-article-signals',
  // Connector 1.24
  'seo-h1-fallback',
  // Connector 1.25
  'seo-schema-repair',
  // Connector 1.27
  'seo-page-language',
  // Connector 1.29
  'seo-conditional-get',
  // Connector 1.32
  'seo-meta-fallback',
  'seo-title-fallback',
  'seo-viewport',
  'seo-hreflang-default',
  'seo-favicon',
  // Connector 1.36
  'seo-crawl-traps',
]);

/**
 * Fixers whose change cannot be undone (deleted rows, or a default role the
 * connector refuses to restore). They are never ticked in advance, and the
 * Applied changes list shows them without Undo.
 */
export const PERMANENT_FIXER_IDS: ReadonlySet<string> = new Set([
  'wordpress-fix-default-role',
  'wordpress-clean-transients',
  'wordpress-limit-revisions',
]);

/**
 * How the user resolves a finding:
 * - automatic: a registered fixer applies, verifies and can undo it
 * - guided: we give the steps; the user does them and re-scans
 * - manual: needs the host or a developer
 */
export type FixMode = 'automatic' | 'guided' | 'manual';

export function fixModeFor(fixerId: string | undefined, automation: FixAutomation | undefined): FixMode {
  if (fixerId && automation === 'auto' && AUTOMATIC_FIXER_IDS.has(fixerId)) return 'automatic';
  if (automation === 'guided' || automation === 'auto') return 'guided';
  return 'manual';
}
