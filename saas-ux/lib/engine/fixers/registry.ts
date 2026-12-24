// lib/engine/fixers/registry.ts
//
// Every automated fix is registered here. Findings reach a fixer through
// their `FixRef.fixerId`; anything without a registered fixer falls back to
// guided review in the planner.

import type { ConnectorFixer } from './types';
import {
  blockUserEnumerationFixer,
  disableFileEditorFixer,
  disableXmlRpcFixer,
} from './wordpress/connector-settings';
import { securityHeadersFixer } from './wordpress/security-headers';
import {
  cleanTransientsFixer,
  configPermissionsFixer,
  defaultRoleFixer,
  pluginAutoUpdatesFixer,
  revisionsFixer,
} from './wordpress/site-maintenance';
import { aiSearchAccessFixer, llmsTxtFixer, siteSchemaFixer } from './wordpress/geo';
import { articleSignalsFixer, canonicalFixer, h1FallbackFixer, conditionalGetFixer, crawlTrapsFixer, metaFallbackFixer, titleFallbackFixer, viewportFixer, hreflangDefaultFixer, faviconFixer, pageLanguageFixer, schemaRepairFixer, pageSchemaFixer, singleH1Fixer, sitemapFixer, socialTagsFixer } from './wordpress/seo-page';

const FIXERS: ReadonlyArray<ConnectorFixer> = [
  blockUserEnumerationFixer,
  disableXmlRpcFixer,
  securityHeadersFixer,
  // Connector 1.7
  disableFileEditorFixer,
  defaultRoleFixer,
  configPermissionsFixer,
  cleanTransientsFixer,
  revisionsFixer,
  // Connector 1.46
  pluginAutoUpdatesFixer,
  // Connector 1.12
  llmsTxtFixer,
  aiSearchAccessFixer,
  siteSchemaFixer,
  socialTagsFixer,
  singleH1Fixer,
  // Connector 1.15
  pageSchemaFixer,
  // Connector 1.21
  canonicalFixer,
  // Connector 1.22
  sitemapFixer,
  // Connector 1.23
  articleSignalsFixer,
  // Connector 1.24
  h1FallbackFixer,
  // Connector 1.25
  schemaRepairFixer,
  // Connector 1.27
  pageLanguageFixer,
  // Connector 1.29
  conditionalGetFixer,
  // Connector 1.32
  metaFallbackFixer,
  titleFallbackFixer,
  viewportFixer,
  hreflangDefaultFixer,
  faviconFixer,
  crawlTrapsFixer,
];

const BY_ID = new Map(FIXERS.map((fixer) => [fixer.id, fixer]));

export function getFixer(fixerId: string | undefined | null): ConnectorFixer | undefined {
  return fixerId ? BY_ID.get(fixerId) : undefined;
}

export function listFixers(): ReadonlyArray<ConnectorFixer> {
  return FIXERS;
}
