// lib/wordpress/cleanup.ts
//
// Plugins and themes that are installed but not used, taken from the connector's
// site audit (1.47 or newer), with a hint when an unused plugin does the same job
// as one that is active. The dashboard only ever offers what is listed here, and
// the route checks the person's choice against this list again.

import type { WordPressAuditResponse } from './audit-types';

export interface CleanupPlugin {
  file: string;
  name: string;
  version: string;
  /** Same job as an active plugin: the group name (seo, cache, security, backup, forms). */
  duplicateOf: string | null;
}

export interface CleanupTheme {
  slug: string;
  name: string;
  version: string;
}

export interface CleanupCandidates {
  plugins: CleanupPlugin[];
  themes: CleanupTheme[];
  /** The default theme that stays as a fallback when themes are removed, if any. */
  fallbackTheme: string | null;
}

/** Plugins that overlap; two of one group on a site are almost always one too many. */
const GROUPS: Record<string, readonly string[]> = {
  seo: ['wordpress-seo', 'seo-by-rank-math', 'all-in-one-seo-pack', 'wp-seopress', 'autodescription', 'slim-seo'],
  cache: ['wp-rocket', 'w3-total-cache', 'wp-super-cache', 'litespeed-cache', 'wp-fastest-cache', 'sg-cachepress', 'cache-enabler', 'breeze'],
  security: ['wordfence', 'sucuri-scanner', 'better-wp-security', 'solid-security', 'all-in-one-wp-security-and-firewall', 'defender-security'],
  backup: ['updraftplus', 'backwpup', 'duplicator', 'all-in-one-wp-migration', 'jetpack-backup', 'backupbuddy'],
  forms: ['contact-form-7', 'wpforms-lite', 'ninja-forms', 'gravityforms', 'fluentform', 'formidable'],
};

/** WordPress default themes, oldest first: the newest installed one is the fallback that stays. */
export const DEFAULT_THEMES: readonly string[] = ["twentyten", "twentyeleven", "twentytwelve", "twentythirteen", "twentyfourteen", "twentyfifteen", "twentysixteen", "twentyseventeen", "twentynineteen", "twentytwenty", "twentytwentyone", "twentytwentytwo", "twentytwentythree", "twentytwentyfour", "twentytwentyfive", "twentytwentysix"];

function groupOf(slug: string): string | null {
  const lower = slug.toLowerCase();
  for (const [group, slugs] of Object.entries(GROUPS)) {
    if (slugs.includes(lower)) return group;
  }
  return null;
}

export function cleanupCandidates(audit: WordPressAuditResponse | null): CleanupCandidates {
  const items = audit?.plugins.items ?? [];
  const activeGroups = new Set<string>();
  for (const item of items) {
    const group = item.active ? groupOf(item.slug) : null;
    if (group) activeGroups.add(group);
  }

  const plugins: CleanupPlugin[] = items
    // Older connectors send no file name: nothing can be offered then.
    .filter((item) => !item.active && typeof item.file === 'string' && item.file.length > 0)
    // The connector never deletes itself, so it is not offered either.
    .filter((item) => item.slug !== 'getsafe-360-ai' && item.slug !== 'getsafe360-connector')
    .map((item) => {
      const group = groupOf(item.slug);
      return {
        file: item.file as string,
        name: item.name || item.slug,
        version: item.version,
        duplicateOf: group && activeGroups.has(group) ? group : null,
      };
    });

  const themeItems = audit?.themes.items ?? [];
  const rank = (slug: string) => DEFAULT_THEMES.indexOf(slug);
  const defaults = themeItems.filter((item) => item.fallback).map((item) => item.slug).sort((a, b) => rank(b) - rank(a));
  const usesDefault = themeItems.some((item) => item.inUse && item.fallback);
  const fallbackTheme = usesDefault || defaults.length === 0 ? null : defaults[0];
  const themes: CleanupTheme[] = themeItems
    .filter((item) => !item.inUse && item.slug !== fallbackTheme)
    .map((item) => ({ slug: item.slug, name: item.name || item.slug, version: item.version }));

  return { plugins, themes, fallbackTheme };
}
