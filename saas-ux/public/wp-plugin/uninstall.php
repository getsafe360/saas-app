<?php
/**
 * Runs when the plugin is deleted from the Plugins screen: removes everything
 * it stored, so nothing of it is left on the site.
 */

if (!defined('WP_UNINSTALL_PLUGIN')) exit;

/** Removes this plugin's options and transients from the current site. */
function getsafe360_uninstall_site() {
  global $wpdb;
  foreach ([
    'getsafe360_connector',        // site ID and key from pairing
    'getsafe360_action_state',
    'getsafe360_fix_log',
    'getsafe360_seo_injections',
    'getsafe360_security_headers',
    'getsafe360_restore_points',
    'getsafe360_llms_txt',
    'getsafe360_ai_crawler_rules',
    'getsafe360_schema',
    'getsafe360_social_tags',
    'getsafe360_share_image',
    'getsafe360_page_schema',
    'getsafe360_canonical',
    'getsafe360_sitemap',
    'getsafe360_article_signals',
    'getsafe360_h1_fallback',
    'getsafe360_schema_repair',
    'getsafe360_page_language',
    'getsafe360_archive_noindex',
    'getsafe360_conditional_get',
    'getsafe360_meta_fallback',
    'getsafe360_title_fallback',
    'getsafe360_viewport',
    'getsafe360_hreflang_default',
    'getsafe360_favicon',
    'getsafe360_crawl_traps',
    'getsafe360_indexnow',
    'getsafe360_thin_terms',
    'getsafe360_change_stamp',
    'getsafe360_heading_fix',
    'getsafe360_redirects',        // 301 rules for missing addresses
    'getsafe360_pending_actions',  // security changes waiting for approval
    'getsafe360_auto_apply',       // the administrator's choice to skip approval
    'getsafe360_local_changes',    // approved changes that can be undone
    'getsafe360_undone_changes',   // WordPress-side undo confirmations
  ] as $option) {
    delete_option($option);
  }

  // The share card this plugin added to the Media Library.
  $cards = get_posts(['post_type' => 'attachment', 'post_status' => 'any', 'meta_key' => '_getsafe360_share_card', 'fields' => 'ids', 'posts_per_page' => -1]); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key -- one-off cleanup.
  foreach ($cards as $card) {
    wp_delete_attachment($card, true);
  }

  // The per-page social images (1.30) and the notes that point at them.
  $page_cards = get_posts(['post_type' => 'attachment', 'post_status' => 'any', 'meta_key' => '_getsafe360_page_card', 'fields' => 'ids', 'posts_per_page' => -1]); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key -- one-off cleanup.
  foreach ($page_cards as $card) {
    wp_delete_attachment($card, true);
  }
  delete_post_meta_by_key('_getsafe360_social_image');

  delete_transient('getsafe360_platform_status');

  // Titles and descriptions the connector kept itself (those in Yoast or Rank Math fields stay theirs).
  delete_post_meta_by_key('_getsafe360_seo_title');
  delete_post_meta_by_key('_getsafe360_seo_description');
  // Reviewed per-page structured data (FAQ, local business).
  delete_post_meta_by_key('_getsafe360_page_jsonld');

  delete_transient('getsafe360_audit_scans');
  delete_transient('getsafe360_llms_latest');

  // Cached official checksums, one site transient per WordPress version and locale.
  // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off cleanup of this plugin's own transients.
  $names = $wpdb->get_col($wpdb->prepare(
    "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s",
    $wpdb->esc_like('_site_transient_getsafe360_core_sums_') . '%'
  ));
  foreach ($names as $name) {
    delete_site_transient(substr($name, strlen('_site_transient_')));
  }
  // The same cache from versions that stored it as a regular transient.
  // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off cleanup of this plugin's own transients.
  $legacy = $wpdb->get_col($wpdb->prepare(
    "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s",
    $wpdb->esc_like('_transient_getsafe360_core_sums_') . '%'
  ));
  foreach ($legacy as $name) {
    delete_transient(substr($name, strlen('_transient_')));
  }
}

// On a network every site may have been connected on its own.
if (is_multisite()) {
  foreach (get_sites(['fields' => 'ids', 'number' => 0]) as $getsafe360_blog_id) {
    switch_to_blog($getsafe360_blog_id);
    getsafe360_uninstall_site();
    restore_current_blog();
  }
} else {
  getsafe360_uninstall_site();
}

// Restore points left by versions before 1.14 (the folder is only ours).
$getsafe360_dir = WP_CONTENT_DIR . '/getsafe360-backups';
if (is_dir($getsafe360_dir)) {
  require_once ABSPATH . 'wp-admin/includes/file.php';
  if (WP_Filesystem()) {
    global $wp_filesystem;
    $wp_filesystem->delete($getsafe360_dir, true);
  }
}
