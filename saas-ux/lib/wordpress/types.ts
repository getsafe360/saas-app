import type { WordPressAuditResponse } from './audit-types';
export type WordPressBuilder =
  | 'divi'
  | 'elementor'
  | 'gutenberg'
  | 'bricks'
  | 'beaver'
  | 'oxygen'
  | 'unknown';

export type WordPressSeoPlugin =
  | 'yoast'
  | 'rankmath'
  | 'aioseo'
  | 'seopress'
  | 'none'
  | 'unknown';

export type WordPressIssueCategory =
  | 'branding'
  | 'content'
  | 'media'
  | 'seo'
  | 'layout'
  | 'technical';

export type WordPressIssueSeverity = 'low' | 'medium' | 'high';

export interface WordPressThemeInfo {
  name?: string;
  stylesheet: string;
  template: string;
  hasChildTheme: boolean | null;
}

export interface WordPressFrontPageInfo {
  pageId?: number;
  title?: string;
  slug?: string;
}

export interface WordPressIssue {
  id: string;
  category: WordPressIssueCategory;
  severity: WordPressIssueSeverity;
  title: string;
  detail: string;
}

export interface WordPressCapabilitySummary {
  read: boolean;
  write: boolean;
  themeFiles: boolean;
  mediaUpload: boolean;
  pageUpdate: boolean;
  rollback: boolean;
  raw: Record<string, boolean>;
}

export interface WordPressConnectorProtectionState {
  disableXmlRpc: boolean;
  blockUserEnumeration: boolean;
  /** Connector ≥ 1.7. */
  disableFileEditor?: boolean;
  /** Connector ≥ 1.7. */
  enableCoreSecurityUpdates?: boolean;
}

export interface WordPressSiteSnapshot {
  siteUrl: string;
  inspectedAt: string;
  wpVersion?: string;
  pluginVersion?: string;
  phpVersion?: string;
  mysqlVersion?: string;
  activeTheme: WordPressThemeInfo;
  builder: WordPressBuilder;
  seoPlugin: WordPressSeoPlugin;
  activePlugins: string[];
  frontPage?: WordPressFrontPageInfo;
  capabilities: WordPressCapabilitySummary;
  /** Protections switched on by the GetSafe 360 connector; absent before 1.4. */
  protections?: WordPressConnectorProtectionState;
  /** Read-only site audit (connector ≥ 1.6, capability `siteAudit`). */
  audit?: WordPressAuditResponse;
  /** Health score computed when this snapshot was taken; feeds trends. */
  health?: {
    overall: number | null;
    coverage: number;
    categories: Partial<Record<string, number | null>>;
    /** Failing and warning checks at that time (for client reports); absent on older snapshots. */
    problems?: Array<{ id: string; severity: 'critical' | 'high' | 'medium' | 'low' }>;
  };
  issues: WordPressIssue[];
}

export type WordPressActionType =
  | 'create_child_theme'
  | 'upload_brand_assets'
  | 'activate_theme'
  | 'update_page_content'
  | 'create_page'
  | 'set_front_page'
  | 'update_theme_css'
  | 'update_theme_php'
  | 'create_menu'
  | 'assign_menu'
  | 'fix_broken_images'
  | 'apply_schema'
  | 'update_connector_setting'
  | 'set_security_headers'
  | 'set_config_permissions'
  | 'set_default_role'
  | 'set_plugin_auto_updates'
  | 'delete_plugins'
  | 'delete_themes'
  | 'cleanup_database'
  | 'update_plugins'
  | 'restore_plugins'
  | 'restore_core_files'
  | 'quarantine_core_files'
  | 'restore_core_backup'
  | 'set_llms_txt'
  | 'set_ai_crawler_rules'
  | 'set_schema'
  | 'set_seo_meta'
  | 'set_social_tags'
  | 'set_canonical'
  | 'set_sitemap'
  | 'set_article_signals'
  | 'set_h1_fallback'
  | 'set_schema_repair'
  | 'set_page_language'
  | 'set_archive_noindex'
  | 'set_conditional_get'
  | 'set_meta_fallback'
  | 'set_title_fallback'
  | 'set_viewport'
  | 'set_hreflang_default'
  | 'set_favicon'
  | 'set_crawl_traps'
  | 'set_indexnow'
  | 'set_thin_term_noindex'
  | 'set_page_social_images'
  | 'set_page_schema'
  | 'set_page_jsonld'
  | 'set_image_alt'
  | 'set_redirect'
  | 'set_search_visibility'
  | 'set_attachment_pages'
  | 'set_heading_fix'
  | 'flush_cache'
  | 'verify_render';

export type WordPressActionRisk = 'low' | 'medium' | 'high';
export type WordPressVerificationKind = 'api' | 'visual' | 'content' | 'mixed';
export type WordPressActionStatus = 'planned' | 'applied' | 'skipped' | 'failed';

export interface WordPressVerificationResult {
  success: boolean;
  checkedAt: string;
  message?: string;
  screenshotUrl?: string;
  issues?: WordPressIssue[];
}

export interface WordPressVerificationCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface WordPressDetailedVerificationResult extends WordPressVerificationResult {
  checks: WordPressVerificationCheck[];
}

export const CONNECTOR_SETTING_KEYS = [
  'disableXmlRpc',
  'blockUserEnumeration',
  'disableFileEditor',
] as const;

export interface WordPressConnectorSettingPayload {
  key: (typeof CONNECTOR_SETTING_KEYS)[number];
  enabled: boolean;
}

export interface WordPressPlannedAction {
  id: string;
  type: WordPressActionType;
  title: string;
  description: string;
  risk: WordPressActionRisk;
  autoApplyEligible: boolean;
  requiresApproval: boolean;
  requiredCapabilities: string[];
  verification?: {
    kind: WordPressVerificationKind;
    expectation: string;
    assertions?: string[];
  };
  payload: Record<string, unknown>;
}

export interface WordPressActionPlan {
  siteId: string;
  source: 'ai' | 'system' | 'mixed';
  objective: string;
  builder: WordPressBuilder;
  actions: WordPressPlannedAction[];
}

/** Header name → value; null removes it. `replace` swaps the whole set (rollback). */
export interface WordPressSecurityHeadersPayload {
  headers: Record<string, string | null>;
  replace?: boolean;
}

/** `tighten` drops the "others" bits; an octal string (rollback) restores a previous mode. */
export interface WordPressConfigPermissionsPayload {
  mode: 'tighten' | string;
}

/** Only roles without administrative or editor capabilities are accepted by the connector. */
export interface WordPressDefaultRolePayload {
  role: string;
}

/** Connector 1.46: turn plugin auto-updates on for every installed plugin, or restore the list that was set before. */
export type WordPressPluginAutoUpdatesPayload = { enabled: true } | { restore: string[] };

export interface WordPressCleanupPayload {
  task: 'expired_transients' | 'revisions';
}

/** Connector 1.12: the llms.txt served at the site root; null removes it. */
export interface WordPressLlmsTxtPayload {
  content: string | null;
}

/** Connector 1.12: per AI crawler rules in the virtual robots.txt; null removes the connector's rule. */
export interface WordPressAiCrawlerRulesPayload {
  rules: Record<string, 'allow' | 'block' | null>;
}

/** Connector 1.12: home-page schema; an empty `types` list removes it. */
/** Connector 1.15: posts, pages and products carry the schema.org markup they lack, built per page. */
export interface WordPressPageSchemaPayload {
  enabled: boolean;
}

/** Connector 1.13: every page gets the Open Graph / Twitter tags it lacks, from its own data. */
export interface WordPressSocialTagsPayload {
  enabled: boolean;
  /**
   * Connector 1.15: the designed share card (1200 x 630 PNG, base64) to add to the
   * Media Library; null removes the card the connector added; absent leaves it.
   */
  shareImage?: { data: string; mime: 'image/png' } | null;
}

/** Connector 1.21: pages without a canonical tag get one that points to themselves. */
export interface WordPressCanonicalPayload {
  enabled: boolean;
}

/** Connector 1.22: WordPress's own sitemap is kept on and named in robots.txt. */
export interface WordPressSitemapPayload {
  enabled: boolean;
}

/** Connector 1.23: posts and pages state their author and dates in the head. */
export interface WordPressArticleSignalsPayload {
  enabled: boolean;
}

/** Connector 1.24: pages with no H1 get one with their title, hidden from sight. */
export interface WordPressH1FallbackPayload {
  enabled: boolean;
}

/** Connector 1.25: structured data that is not valid JSON is repaired as the page is sent. */
export interface WordPressSchemaRepairPayload {
  enabled: boolean;
}

/** Connector 1.27: a page whose <html> tag names no language gets the site language. */
export interface WordPressPageLanguagePayload {
  enabled: boolean;
}

/** Connector 1.37: tell search engines that support IndexNow when a page is published or updated. */
export interface WordPressIndexNowPayload {
  enabled: boolean;
}

/** Connector 1.36: robots.txt keeps crawlers out of internal search results and reply links. */
export interface WordPressCrawlTrapsPayload {
  enabled: boolean;
}

/** Connector 1.44: sites without a site icon use their logo as the icon. */
export interface WordPressFaviconPayload {
  enabled: boolean;
}

/** Connector 1.43: pages that link language versions without an x-default get one. */
export interface WordPressHreflangDefaultPayload {
  enabled: boolean;
}

/** Connector 1.42: pages without a viewport tag get the standard one. */
export interface WordPressViewportPayload {
  enabled: boolean;
}

/** Connector 1.41: pages without a title tag get one built the WordPress way. */
export interface WordPressTitleFallbackPayload {
  enabled: boolean;
}

/** Connector 1.32: pages without a meta description get one made from their own words. */
export interface WordPressMetaFallbackPayload {
  enabled: boolean;
}

/** Connector 1.31: tag and category pages with fewer than three posts ask search engines not to index them. */
export interface WordPressThinTermNoindexPayload {
  enabled: boolean;
}

/** Connector 1.30: a card per page. `images` adds (at most 5 at a time); `remove` takes cards away, and is the undo. */
export interface WordPressPageSocialImagesPayload {
  images?: Array<{ postId: number; image: { data: string; mime: 'image/png' } }>;
  remove?: number[];
}

/** Connector 1.29: crawlers get a change date and a short "not modified" answer. */
export interface WordPressConditionalGetPayload {
  enabled: boolean;
}

/** Connector 1.28: date archives and a single author's page ask search engines not to index them. */
export interface WordPressArchiveNoindexPayload {
  enabled: boolean;
}

/** Connector 1.13: later H1s on a page are shown as H2s; `css` is the theme's H1 rules rewritten for them. */
export interface WordPressHeadingFixPayload {
  enabled: boolean;
  css?: string;
}

export interface WordPressSchemaPayload {
  types: Array<'Organization' | 'WebSite'>;
  sameAs?: string[];
}

/**
 * Connector 1.12: a page's title and description, written into Yoast or Rank
 * Math when active. null removes a value; `restore` (undo) lifts the length limits.
 */
export interface WordPressSeoMetaPayload {
  postId?: number;
  path?: string;
  title?: string | null;
  description?: string | null;
  restore?: boolean;
}

/**
 * A reviewed schema.org block for one page (connector 1.16). `jsonld: null` removes the block of that
 * kind; `restore` marks an undo, which puts back what the connector returned.
 */
export interface WordPressPageJsonldPayload {
  postId?: number;
  path?: string;
  key: 'FAQPage' | 'LocalBusiness';
  jsonld: Record<string, unknown> | null;
  restore?: boolean;
}

/**
 * Alt text of one image in the Media library (connector 1.17). The image is named by
 * its address on the site; an undo names the attachment and puts back the previous text
 * (null = there was none).
 */
export interface WordPressImageAltPayload {
  url?: string;
  attachmentId?: number;
  alt: string | null;
  restore?: boolean;
}

/**
 * A 301 rule from a missing address to a page of the site (connector 1.18). `to: null` with
 * `restore` removes the rule (an undo of a new rule).
 */
export interface WordPressRedirectPayload {
  from: string;
  to: string | null;
  restore?: boolean;
}

/** Show the site to search engines (connector 1.19); an undo hides it again. */
export interface WordPressSearchVisibilityPayload {
  visible: boolean;
  restore?: boolean;
}

/** Switch media pages off (connector 1.26); an undo switches them on again. */
export interface WordPressAttachmentPagesPayload {
  enabled: boolean;
  restore?: boolean;
}

/** What /pull and /capabilities report about SEO (connector 1.12). */
export interface WordPressSeoEnvironment {
  seoPlugin: 'yoast' | 'rank-math' | 'aioseo' | 'seopress' | null;
  rootInstall: boolean;
  robotsFile: boolean;
  llmsFile: boolean;
  searchVisible: boolean;
  /** Every Media Library file has its own page; null before WordPress 6.4 (1.26). */
  attachmentPages?: boolean | null;
  /** Files in the Media Library (1.26). */
  mediaCount?: number;
  staticHomePage: boolean;
  llmsTxt: boolean;
  aiCrawlerRules: Record<string, 'allow' | 'block'>;
  schemaTypes: string[];
  /** Profile addresses on the stored Organization markup (1.20). */
  schemaSameAs?: string[];
  /** Connector 1.13. */
  socialTags?: boolean;
  /** A featured image, logo or site icon exists for share previews (1.13). */
  socialImage?: boolean;
  /** A share card designed by GetSafe 360 is installed (1.15). */
  shareImage?: boolean;
  /** Public site data the share card is drawn from (1.15). */
  brand?: { name: string; tagline: string; logo: string | null };
  /** Page schema from the connector is on (1.15). */
  pageSchema?: boolean;
  /** Canonical tags from the connector are on (1.21). */
  canonical?: boolean;
  /** The connector keeps the XML sitemap on and named in robots.txt (1.22). */
  sitemap?: boolean;
  /** Author and date tags from the connector are on (1.23). */
  articleSignals?: boolean;
  /** Pages without an H1 get a hidden one from the connector (1.24). */
  h1Fallback?: boolean;
  /** Broken structured data is repaired by the connector (1.25). */
  schemaRepair?: boolean;
  /** Pages without a lang attribute get the site language from the connector (1.27). */
  pageLanguage?: boolean;
  /** Pages without a featured image that could get their own share image, and how many already have one (1.30). */
  pageCards?: { count: number; candidates: Array<{ id: number; title: string; url: string }> };
  /** Pages without a meta description get a fallback from the connector (1.32). */
  metaFallback?: boolean;
  titleFallback?: boolean;
  viewport?: boolean;
  hreflangDefault?: boolean;
  favicon?: boolean;
  /** robots.txt keeps crawlers out of internal search and reply links (1.36). */
  crawlTraps?: boolean;
  /** IndexNow (1.37): whether it is on, how many addresses were sent, when last, and whether this is a live site. */
  indexNow?: { on: boolean; sent: number; last: number | null; environment: boolean };
  /** Thin tag and category pages are kept out of search results (1.31), and how many there are. */
  thinTermNoindex?: boolean;
  thinTerms?: { count: number; minPosts: number; examples: string[] };
  /** Pages send Last-Modified and answer crawlers with 304 (1.29). */
  conditionalGet?: boolean;
  /** Thin archives are kept out of search results by the connector (1.28). */
  archiveNoindex?: boolean;
  postCount?: number;
  /** Only one person has published posts. */
  singleAuthor?: boolean;
  /** WooCommerce is active, so products get Product markup (1.15). */
  woocommerce?: boolean;
  headingFix?: boolean;
}

export type WordPressConnectorActionRequest = { runId?: string } & (
  | { id: string; type: 'update_connector_setting'; payload: WordPressConnectorSettingPayload }
  | { id: string; type: 'set_security_headers'; payload: WordPressSecurityHeadersPayload }
  | { id: string; type: 'set_config_permissions'; payload: WordPressConfigPermissionsPayload }
  | { id: string; type: 'set_default_role'; payload: WordPressDefaultRolePayload }
  | { id: string; type: 'set_plugin_auto_updates'; payload: WordPressPluginAutoUpdatesPayload }
  | { id: string; type: 'delete_plugins'; payload: { plugins: string[] } }
  | { id: string; type: 'delete_themes'; payload: { themes: string[] } }
  | { id: string; type: 'cleanup_database'; payload: WordPressCleanupPayload }
  | { id: string; type: 'set_llms_txt'; payload: WordPressLlmsTxtPayload }
  | { id: string; type: 'set_ai_crawler_rules'; payload: WordPressAiCrawlerRulesPayload }
  | { id: string; type: 'set_schema'; payload: WordPressSchemaPayload }
  | { id: string; type: 'set_social_tags'; payload: WordPressSocialTagsPayload }
  | { id: string; type: 'set_canonical'; payload: WordPressCanonicalPayload }
  | { id: string; type: 'set_sitemap'; payload: WordPressSitemapPayload }
  | { id: string; type: 'set_article_signals'; payload: WordPressArticleSignalsPayload }
  | { id: string; type: 'set_h1_fallback'; payload: WordPressH1FallbackPayload }
  | { id: string; type: 'set_schema_repair'; payload: WordPressSchemaRepairPayload }
  | { id: string; type: 'set_page_language'; payload: WordPressPageLanguagePayload }
  | { id: string; type: 'set_archive_noindex'; payload: WordPressArchiveNoindexPayload }
  | { id: string; type: 'set_conditional_get'; payload: WordPressConditionalGetPayload }
  | { id: string; type: 'set_meta_fallback'; payload: WordPressMetaFallbackPayload }
  | { id: string; type: 'set_title_fallback'; payload: WordPressTitleFallbackPayload }
  | { id: string; type: 'set_viewport'; payload: WordPressViewportPayload }
  | { id: string; type: 'set_hreflang_default'; payload: WordPressHreflangDefaultPayload }
  | { id: string; type: 'set_favicon'; payload: WordPressFaviconPayload }
  | { id: string; type: 'set_crawl_traps'; payload: WordPressCrawlTrapsPayload }
  | { id: string; type: 'set_indexnow'; payload: WordPressIndexNowPayload }
  | { id: string; type: 'set_thin_term_noindex'; payload: WordPressThinTermNoindexPayload }
  | { id: string; type: 'set_page_social_images'; payload: WordPressPageSocialImagesPayload }
  | { id: string; type: 'set_page_schema'; payload: WordPressPageSchemaPayload }
  | { id: string; type: 'set_page_jsonld'; payload: WordPressPageJsonldPayload }
  | { id: string; type: 'set_image_alt'; payload: WordPressImageAltPayload }
  | { id: string; type: 'set_redirect'; payload: WordPressRedirectPayload }
  | { id: string; type: 'set_search_visibility'; payload: WordPressSearchVisibilityPayload }
  | { id: string; type: 'set_attachment_pages'; payload: WordPressAttachmentPagesPayload }
  | { id: string; type: 'set_heading_fix'; payload: WordPressHeadingFixPayload }
  | { id: string; type: 'set_seo_meta'; payload: WordPressSeoMetaPayload });

export interface WordPressConnectorActionResult {
  id: string;
  type: WordPressConnectorActionRequest['type'];
  status: 'applied' | 'skipped' | 'failed';
  message: string;
  state?: WordPressConnectorProtectionState | Record<string, unknown> | null;
  rollback?: WordPressConnectorActionRequest | null;
  /** Plugin 1.14: a security change held until a WordPress administrator approves it. */
  pendingApproval?: boolean;
}

export interface WordPressActionExecutionResult {
  actionId: string;
  type: WordPressActionType;
  title: string;
  status: WordPressActionStatus;
  applied: boolean;
  autoApplied: boolean;
  message: string;
  requiresApproval: boolean;
  /** The plugin queued the change; it is applied only when a WordPress administrator approves it. */
  awaitingApproval?: boolean;
  verification?: WordPressDetailedVerificationResult;
  rollback?: WordPressConnectorActionRequest | null;
  connectorResult?: WordPressConnectorActionResult | null;
}
