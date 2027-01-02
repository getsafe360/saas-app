<?php
/**
 * Plugin Name: GetSafe 360 AI
 * Plugin URI: https://www.getsafe360.ai/docs/wordpress-connector
 * Description: Website Intelligence Platform for WordPress: health, security, SEO, speed and accessibility checks, with safe one-click fixes you can undo.
 * Version: 1.48.1
 * Author: GetSafe 360 AI
 * Author URI: https://www.getsafe360.ai
 * License: GPLv2 or later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Requires at least: 5.7
 * Requires PHP: 7.2
 * Text Domain: getsafe-360-ai
 */

if (!defined('ABSPATH')) exit;

define('GETSAFE360_PLUGIN_FILE', __FILE__);

class GetSafe360_AI {
  const VERSION = '1.48.1';
  const SECURITY_HEADERS_OPTION = 'getsafe360_security_headers';
  const OPTION = 'getsafe360_connector';
  /** Set by the site administrator in wp-admin: security changes from GetSafe 360 AI then apply without waiting for approval. */
  const AUTO_APPLY_OPTION = 'getsafe360_auto_apply';
  const ACTION_STATE_OPTION = 'getsafe360_action_state';
  /** The GetSafe 360 service. Staging setups can point elsewhere with the GETSAFE360_API_BASE constant. */
  const API_BASE = 'https://www.getsafe360.ai';
  /** Markup allowed in translated admin sentences. */
  const INLINE_HTML = [
    'strong' => [],
    'code'   => [],
    'a'      => ['href' => [], 'target' => [], 'rel' => []],
  ];
  /** Tags an SEO fix may place in <head> (JSON-LD is handled separately). */
  const HEAD_HTML = [
    'meta' => ['name' => [], 'property' => [], 'content' => [], 'charset' => [], 'http-equiv' => []],
    'link' => ['rel' => [], 'href' => [], 'type' => [], 'sizes' => [], 'hreflang' => [], 'media' => []],
  ];
  /** Revisions kept per post by the revisions cleanup. */
  const REVISIONS_KEEP = 5;
  /** Well under the SaaS client's 10 s request timeout, so the caller always gets the result. */
  const CLEANUP_BUDGET_SECONDS = 6.0;

  /** Connector settings the SaaS may toggle, with their labels for result messages. */
  const SETTING_LABELS = [
    'disableXmlRpc'             => 'XML-RPC protection',
    'blockUserEnumeration'      => 'user enumeration protection',
    'disableFileEditor'         => 'theme and plugin file editor lock',
  ];

  /** Capabilities a default role must never carry: they would let anyone who registers take over the site. */
  const PRIVILEGED_CAPS = [
    'manage_options', 'edit_users', 'create_users', 'promote_users', 'delete_users',
    'install_plugins', 'activate_plugins', 'edit_plugins', 'edit_themes', 'unfiltered_upload',
    // Site management: updates, themes, settings and the user list.
    'update_core', 'update_plugins', 'update_themes', 'install_themes', 'delete_plugins', 'delete_themes',
    'switch_themes', 'edit_theme_options', 'customize', 'edit_files', 'list_users', 'remove_users',
    'import', 'export', 'edit_dashboard',
    // Network level on multisite.
    'manage_network', 'manage_sites', 'manage_network_users', 'manage_network_plugins',
    'manage_network_themes', 'manage_network_options', 'upgrade_network', 'setup_network',
    // Editor level: publishing raw HTML or rewriting other people's content.
    'unfiltered_html', 'edit_others_posts', 'delete_others_posts', 'edit_others_pages',
  ];

  private $state_cache = null;

  public function __construct() {
    add_action('admin_menu', [$this, 'menu']);
    add_action('admin_notices', [$this, 'pending_actions_notice']);
    add_action('rest_api_init', [$this, 'routes']);
    add_action('admin_enqueue_scripts', [$this, 'enqueue_admin_assets']);
    add_action('wp_head', [$this, 'output_seo_injections'], 5);
    add_action('wp_head', [$this, 'output_meta_description'], 1);
    add_action('wp_head', [$this, 'output_schema'], 6);
    add_action('wp_head', [$this, 'output_page_jsonld'], 7);
    add_filter('pre_get_document_title', [$this, 'filter_document_title'], 20);
    add_filter('robots_txt', [$this, 'filter_robots_txt'], 99, 2);
    add_filter('wp_sitemaps_enabled', [$this, 'filter_sitemaps_enabled'], PHP_INT_MAX);
    add_filter('wp_robots', [$this, 'filter_archive_robots'], 99);
    add_filter('wp_headers', [$this, 'filter_conditional_headers'], 99);
    add_filter('wp_headers', [$this, 'filter_feed_headers'], 98);
    add_action('parse_request', [$this, 'serve_indexnow_key'], 0);
    add_action('transition_post_status', [$this, 'queue_indexnow'], 10, 3);
    add_action('shutdown', [$this, 'send_indexnow']);
    add_filter('wp_robots', [$this, 'filter_thin_term_robots'], 99);
    add_filter('wp_sitemaps_taxonomies_query_args', [$this, 'filter_thin_term_sitemap'], 99, 2);
    add_action('before_delete_post', [$this, 'delete_page_card_with_post']);
    $this->watch_content_changes();
    add_filter('wp_sitemaps_add_provider', [$this, 'filter_archive_sitemap_provider'], 99, 2);
    add_action('parse_request', [$this, 'serve_llms_txt'], 0);
    add_action('template_redirect', [$this, 'maybe_enhance_output'], 0);
    add_action('wp_enqueue_scripts', [$this, 'enqueue_heading_css']);
    add_filter('xmlrpc_enabled', [$this, 'filter_xmlrpc_enabled']);
    add_filter('rest_endpoints', [$this, 'filter_rest_endpoints']);
    add_action('template_redirect', [$this, 'block_author_enumeration']);
    add_action('template_redirect', [$this, 'maybe_redirect'], 1);
    add_action('send_headers', [$this, 'send_security_headers']);
    add_filter('map_meta_cap', [$this, 'filter_file_editor_caps'], 10, 2);
    add_filter('plugin_action_links_' . plugin_basename(GETSAFE360_PLUGIN_FILE), [$this, 'action_links']);
    add_filter('plugin_row_meta', [$this, 'row_meta_new_tab'], 10, 2);
  }

  const STATUS_TRANSIENT = 'getsafe360_platform_status';

  /**
   * Whether GetSafe 360 still knows this site and its key: 'known', 'unknown' (the site was removed
   * from the dashboard, or paired with another account or environment) or 'unreachable'. Asked at
   * most every 10 minutes; only the site ID and the key hash the gateway already uses are sent.
   */
  private function platform_status($opt) {
    if (empty($opt['site_id']) || empty($opt['site_token'])) return 'unknown';
    $cached = get_transient(self::STATUS_TRANSIENT);
    if (is_array($cached) && isset($cached['site'], $cached['status']) && $cached['site'] === $opt['site_id']) return $cached['status'];
    $resp = wp_remote_post($this->api_base() . '/api/connect/status', [
      'timeout' => 5,
      'headers' => ['Content-Type' => 'application/json', 'X-Site-Key' => hash('sha256', $opt['site_token'])],
      'body'    => wp_json_encode(['siteId' => $opt['site_id']]),
    ]);
    if (is_wp_error($resp) || wp_remote_retrieve_response_code($resp) !== 200) return 'unreachable';
    $body = json_decode(wp_remote_retrieve_body($resp), true);
    $status = is_array($body) && !empty($body['known']) ? 'known' : 'unknown';
    set_transient(self::STATUS_TRANSIENT, ['site' => $opt['site_id'], 'status' => $status], 10 * MINUTE_IN_SECONDS);
    return $status;
  }

  /** Base URL of the GetSafe 360 service, without a trailing slash. */
  private function api_base() {
    if (defined('GETSAFE360_API_BASE') && is_string(GETSAFE360_API_BASE) && strpos(GETSAFE360_API_BASE, 'https://') === 0) {
      return untrailingslashit(GETSAFE360_API_BASE);
    }
    return self::API_BASE;
  }

  // ---------- helpers ----------

  private function str_ends_with($haystack, $needle) {
    $len = strlen($needle);
    if ($len === 0) return true;
    return (substr($haystack, -$len) === $needle);
  }

  private function mask($s, $keepStart = 6, $keepEnd = 2) {
    if (!$s) return '';
    $len = strlen($s);
    if ($len <= $keepStart + $keepEnd) return str_repeat('*', $len);
    return substr($s, 0, $keepStart) . str_repeat('*', max(0, $len - $keepStart - $keepEnd)) . substr($s, -$keepEnd);
  }

  private function api_headers() {
    $headers = [
      'Content-Type' => 'application/json',
      'Accept'       => 'application/json',
    ];

    // Add bypass header only for protected *.vercel.app previews AND when token is defined
    // This is only used for development/staging environments
    $host = wp_parse_url($this->api_base(), PHP_URL_HOST);
    if ($host && $this->str_ends_with($host, '.vercel.app') && defined('VERCEL_AUTOMATION_BYPASS_SECRET') && VERCEL_AUTOMATION_BYPASS_SECRET) {
      $headers['x-vercel-protection-bypass'] = VERCEL_AUTOMATION_BYPASS_SECRET;
    }
    return $headers;
  }

  private function get_action_state() {
    // map_meta_cap runs many times per request, so the state is read once.
    if ($this->state_cache !== null) {
      return $this->state_cache;
    }
    $defaults = array_fill_keys(array_keys(self::SETTING_LABELS), false);

    $state = get_option(self::ACTION_STATE_OPTION, []);
    $this->state_cache = is_array($state) ? array_merge($defaults, $state) : $defaults;
    return $this->state_cache;
  }

  private function update_action_state($state) {
    update_option(self::ACTION_STATE_OPTION, $state, false);
    $this->state_cache = $state;
    return $state;
  }

  /** Uniform result entry for the actions route. */
  private function action_result($action_id, $type, $status, $message, $state = null, $rollback = null) {
    return [
      'id'       => $action_id,
      'type'     => $type,
      'status'   => $status,
      'message'  => $message,
      'state'    => $state,
      'rollback' => $rollback,
    ];
  }

  private function render_notice($type, $title, $message = '', $debug = null) {
    // $type: success | error | warning | info
    $class = 'notice notice-' . $type;
    echo '<div class="' . esc_attr($class) . '"><p><strong>' . esc_html($title) . '</strong>';
    if ($message) echo ' — ' . esc_html($message);
    echo '</p>';

    if ($debug && (defined('WP_DEBUG') && WP_DEBUG)) {
      echo '<details style="margin: 8px 0;"><summary>' . esc_html__('Debug Information', 'getsafe-360-ai') . '</summary>';
      echo '<pre style="white-space: pre-wrap; font-size: 11px; background:#f6f7f7; padding:8px; border:1px solid #ccd0d4; overflow:auto;">';
      echo esc_html(wp_json_encode($debug, JSON_PRETTY_PRINT));
      echo '</pre></details>';
    }
    echo '</div>';
  }

  /** Returns a base64 data-URI of the GetSafe 360 AI brand icon (blue, single-path). */
  private function svg_icon_base64() {
    $svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 287 282"><path fill="currentColor" fill-rule="evenodd" d="M 137.5 56.9 C 124.7 60.4 110.9 68.4 105.7 75.3 C 99.3 83.9 91.9 98.0 87.5 110.2 C 85.8 114.8 85.8 114.8 81.0 111.4 C 78.4 109.5 74.5 107.4 72.4 106.6 C 68.6 105.3 68.6 105.3 83.2 90.9 C 97.8 76.5 97.8 76.5 98.4 70 C 98.8 66.4 99.3 62.0 99.7 60.3 C 100.2 57 100.2 57 60.3 57 C 15.7 57 19.4 55.3 17.4 76.8 C 16.7 84.2 16.7 84.2 37.1 83.8 C 57.5 83.5 57.5 83.5 46 94.8 C 25.9 114.6 26.3 113.9 29.0 122.6 C 31.4 130 31.4 130 37.8 130 C 55.5 130 64.7 136.6 60.6 146.4 C 56.0 157.4 37.1 158.6 23.4 148.8 C 20.4 146.6 17.5 145.2 17.0 145.6 C 2.4 161.5 -1.1 168.8 3.8 173.0 C 27.3 193.2 69.4 187.8 86.0 162.5 C 87.8 159.7 87.8 159.7 89.3 163.1 C 101.0 190.6 145.5 192.4 168.6 166.4 C 170.8 163.9 170.8 163.9 173.3 168.3 C 185.8 189.5 221.0 191.5 241.3 172.2 C 267.3 147.3 273.3 80.7 251.1 63.1 C 221.8 39.9 182.7 60.4 170.5 105.3 C 168.9 111.1 168.9 111.1 165.2 107.9 C 156.3 100.0 139.6 97.0 128.3 101.3 C 123.1 103.2 123.1 103.0 127.5 97.0 C 135.7 85.8 149.8 81.4 163.9 85.6 C 166.8 86.4 169.4 86.9 169.7 86.6 C 171.2 85.1 181.0 61.4 180.6 60.3 C 178.8 55.8 149.8 53.5 137.5 56.9 M 282.9 57.1 C 277.8 61.1 269.2 61.6 262.8 58.3 C 259.3 56.6 259.3 57.4 262.6 61.2 C 268.2 68.0 274 84.1 274 93.2 C 274 102.0 279.5 90.0 284.6 70.1 C 288.3 55.9 287.9 53.2 282.9 57.1 M 214.3 85.9 C 202.3 93.2 194.8 143.7 204.2 153.7 C 216.0 166.3 230.2 143.6 231.7 109.5 C 232.7 87.5 226.2 78.7 214.3 85.9 M 120.3 126.5 C 108.8 131.5 117.9 156.0 131.3 156.0 C 136.0 156.0 144.9 147.8 145.2 143.2 C 146.2 128.5 134.2 120.4 120.3 126.5 M 173 196.1 C 87.6 276.5 4.5 276.3 21.6 195.8 C 23.1 188.8 19.8 193.9 17.0 202.8 C -15.1 306.3 90.4 308.5 195.8 206.6 C 207.8 194.9 207.6 195.5 200.0 194.7 C 194.9 194.1 188.6 192.4 182 189.7 C 181.0 189.3 177.9 191.5 173 196.1"/></svg>';
    return 'data:image/svg+xml;base64,' . base64_encode($svg);
  }

  // ---------- admin UI ----------

  public function menu() {
    add_menu_page(
      'GetSafe 360 AI',
      'GetSafe 360 AI',
      'manage_options',
      'getsafe360',
      [$this, 'admin_page'],
      $this->svg_icon_base64(),
      80
    );
  }

  /** Add "Settings" to the plugins list action links. */
  /**
   * Plugins screen: the author and plugin-site links lead off the admin, so
   * they open in a new tab (with screen-reader text saying so).
   */
  public function row_meta_new_tab($meta, $file) {
    if ($file !== plugin_basename(GETSAFE360_PLUGIN_FILE)) {
      return $meta;
    }
    $note = '<span class="screen-reader-text"> ' . esc_html__('(opens in a new tab)', 'getsafe-360-ai') . '</span>';
    foreach ($meta as $i => $link) {
      if (is_string($link) && preg_match('#<a href="https://www\.getsafe360\.ai[^"]*"#', $link) && strpos($link, 'target=') === false) {
        $link = preg_replace('#<a href=#', '<a target="_blank" rel="noopener noreferrer" href=', $link, 1);
        $meta[$i] = preg_replace('#</a>#', $note . '</a>', $link, 1);
      }
    }
    return $meta;
  }

  public function action_links($links) {
    $settings_link = '<a href="' . esc_url(admin_url('admin.php?page=getsafe360')) . '">' . esc_html__('Settings', 'getsafe-360-ai') . '</a>';
    array_unshift($links, $settings_link);
    return $links;
  }

  public function enqueue_admin_assets($hook) {
    // Only load on our admin page
    if ($hook !== 'toplevel_page_getsafe360') return;

    // Inline styles for better UX
    $custom_css = "
      .getsafe360-container { max-width: 800px; }
      .getsafe360-card { background: #fff; border: 1px solid #ccd0d4; border-radius: 4px; padding: 20px; margin: 20px 0; }
      .getsafe360-status { display: inline-block; padding: 4px 12px; border-radius: 3px; font-size: 13px; font-weight: 600; }
      .getsafe360-status.connected { background: #d4edda; color: #155724; }
      .getsafe360-status.disconnected { background: #f8d7da; color: #721c24; }
      .getsafe360-status.unverified { background: #fff3cd; color: #856404; }
      .getsafe360-code-input { width: 250px; font-size: 24px; letter-spacing: 8px; text-align: center; padding: 12px; font-family: monospace; }
      .getsafe360-next { background: #f6f7f7; border-left: 4px solid #c3c4c7; padding: 12px; margin: 20px 0 12px; }
      .getsafe360-help { background: #e7f3ff; border-left: 4px solid #0073aa; padding: 12px; margin: 12px 0; }
      .getsafe360-btn-primary { background: #0073aa; color: #fff; border: none; padding: 12px 24px; font-size: 14px; border-radius: 3px; cursor: pointer; }
      .getsafe360-btn-primary:hover { background: #005a87; }
      .getsafe360-btn-danger { background: #dc3545; color: #fff; border: none; padding: 8px 16px; font-size: 13px; border-radius: 3px; cursor: pointer; }
      .getsafe360-btn-danger:hover { background: #c82333; }
      .getsafe360-disconnect-confirm { display: none; background: #fff3cd; border: 1px solid #ffc107; padding: 12px; margin-top: 10px; border-radius: 3px; }
      .getsafe360-deeplink-notice { background: #e8f4e8; border-left: 4px solid #46b450; padding: 10px 14px; margin: 0 0 16px; border-radius: 0 3px 3px 0; font-size: 13px; }
    ";
    wp_add_inline_style('wp-admin', $custom_css);
  }

  public function admin_page() {
    // Handle disconnect
    if (isset($_POST['disconnect']) && check_admin_referer('getsafe360_disconnect')) {
      delete_option(self::OPTION);
      delete_transient(self::STATUS_TRANSIENT);
      delete_option(self::PENDING_OPTION);
      delete_option(self::AUTO_APPLY_OPTION);
      $this->remove_csp_reporting();
      $this->render_notice('success', __('Disconnected', 'getsafe-360-ai'), __('Your site is no longer linked to GetSafe 360. You can reconnect anytime.', 'getsafe-360-ai'));
    }

    // Approve, dismiss or undo a security change (the menu page already requires manage_options).
    if (isset($_POST['gs360_decision'], $_POST['gs360_id']) && current_user_can('manage_options') && check_admin_referer('getsafe360_decision')) {
      $decision = sanitize_key(wp_unslash($_POST['gs360_decision']));
      $decision_id = sanitize_text_field(wp_unslash($_POST['gs360_id']));
      if (in_array($decision, ['apply', 'dismiss', 'undo'], true)) {
        list($notice_type, $notice_message) = $this->handle_owner_decision($decision, $decision_id);
        $this->render_notice($notice_type, $notice_message);
      }
    }

    // Turn "apply security changes without waiting for approval" on or off.
    if (isset($_POST['gs360_auto_apply_save']) && current_user_can('manage_options') && check_admin_referer('getsafe360_auto_apply')) {
      $this->set_auto_apply(!empty($_POST['gs360_auto_apply']));
      $this->render_notice('success', $this->auto_apply_enabled()
        ? __('Automatic security fixes are on.', 'getsafe-360-ai')
        : __('Automatic security fixes are off. Changes will wait for your approval here.', 'getsafe-360-ai'));
    }

    // Handle connect
    if (isset($_POST['pair_code']) && check_admin_referer('getsafe360_connect')) {
      $pair_code = sanitize_text_field(wp_unslash($_POST['pair_code']));
      $site_url = get_site_url();
      $payload = [
        'pairCode'      => $pair_code,
        'siteUrl'       => $site_url,
        'wpVersion'     => get_bloginfo('version'),
        'pluginVersion' => self::VERSION
      ];

      $endpoint = $this->api_base() . '/api/connect/handshake';
      $headers  = $this->api_headers();

      $resp = wp_remote_post($endpoint, [
        'headers'   => $headers,
        'body'      => wp_json_encode($payload),
        'timeout'   => 20,
        'sslverify' => true,
      ]);

      // Build debug context
      $debug = [
        'api_base'   => $this->api_base(),
        'endpoint'   => $endpoint,
        'payload'    => $payload,
        'plugin_version' => self::VERSION,
      ];

      if (is_wp_error($resp)) {
        $error_message = $resp->get_error_message();

        // User-friendly error messages
        if (strpos($error_message, 'timed out') !== false) {
          $user_message = __('Connection timed out. Please check your internet connection and try again.', 'getsafe-360-ai');
        } else if (strpos($error_message, 'SSL') !== false) {
          $user_message = __('SSL certificate verification failed. Your site may need updated SSL certificates.', 'getsafe-360-ai');
        } else {
          $user_message = $error_message;
        }

        $this->render_notice('error', __('Connection Failed', 'getsafe-360-ai'), $user_message, array_merge($debug, ['wp_error' => $resp->get_error_data()]));
      } else {
        $code      = wp_remote_retrieve_response_code($resp);
        $body_raw  = wp_remote_retrieve_body($resp);
        $body_json = json_decode($body_raw, true);

        $debug = array_merge($debug, [
          'http_code'      => $code,
          'response_body'  => is_array($body_json) ? $body_json : $body_raw,
        ]);

        if ($code === 200 && is_array($body_json) && isset($body_json['siteToken'])) {
          delete_transient(self::STATUS_TRANSIENT);
          update_option(self::OPTION, [
            'site_id'      => sanitize_text_field($body_json['siteId']),
            'site_token'   => sanitize_text_field($body_json['siteToken']),
            'connected_at' => time(),
            'wp_version'   => get_bloginfo('version'),
            'plugin_version' => self::VERSION,
          ], false);

          $this->set_auto_apply(!empty($_POST['gs360_auto_apply']));
          $this->render_notice('success', __('Successfully Connected!', 'getsafe-360-ai'), __('Your WordPress site is now linked to GetSafe 360 AI. You can now run security scans and performance checks from your dashboard.', 'getsafe-360-ai'), $debug);
        } else {
          // User-friendly error messages based on server response
          $server_error = is_array($body_json) && isset($body_json['error']) ? $body_json['error'] : 'Handshake error';

          $user_message = '';
          if (strpos($server_error, 'invalid_or_expired') !== false || strpos($server_error, 'code_expired') !== false) {
            $user_message = __('This pairing code has expired. Please generate a new code from your GetSafe 360 AI dashboard.', 'getsafe-360-ai');
          } else if (strpos($server_error, 'already_used') !== false) {
            $user_message = __('This pairing code has already been used. Please generate a new code from your GetSafe 360 AI dashboard.', 'getsafe-360-ai');
          } else {
            $user_message = $server_error;
          }

          $this->render_notice('error', __('Connection Failed', 'getsafe-360-ai'), $user_message, $debug);
        }
      }
    }

    $opt = get_option(self::OPTION, []);
    $is_connected = !empty($opt['site_token']);

    // Deep-link: pre-fill pairing code when arriving via a GetSafe 360 AI deep link.
    // The SaaS dashboard can append ?gs360_code=XXXXXX to the WP admin URL so the
    // code is already filled in — users just click Connect without any copy-paste.
    $prefill_code = '';
    // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- only pre-fills a form field; connecting still needs the nonce-checked submit.
    if (!$is_connected && isset($_GET['gs360_code'])) {
      // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- see above.
      $prefill_code = preg_replace('/[^0-9]/', '', sanitize_text_field(wp_unslash($_GET['gs360_code'])));
      if (strlen($prefill_code) === 6) {
        echo '<div class="getsafe360-deeplink-notice">✓ ' . esc_html__('Pairing code filled in from GetSafe 360 AI — just click Connect.', 'getsafe-360-ai') . '</div>';
      } else {
        $prefill_code = '';
      }
    }
    ?>
      <div class="wrap getsafe360-container">
        <h1 style="display: flex; align-items: center; gap: 12px;">
          <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 287 282" aria-hidden="true">
            <path fill="#167dc4" fill-rule="evenodd" d="M 137.5 56.9 C 124.7 60.4 110.9 68.4 105.7 75.3 C 99.3 83.9 91.9 98.0 87.5 110.2 C 85.8 114.8 85.8 114.8 81.0 111.4 C 78.4 109.5 74.5 107.4 72.4 106.6 C 68.6 105.3 68.6 105.3 83.2 90.9 C 97.8 76.5 97.8 76.5 98.4 70 C 98.8 66.4 99.3 62.0 99.7 60.3 C 100.2 57 100.2 57 60.3 57 C 15.7 57 19.4 55.3 17.4 76.8 C 16.7 84.2 16.7 84.2 37.1 83.8 C 57.5 83.5 57.5 83.5 46 94.8 C 25.9 114.6 26.3 113.9 29.0 122.6 C 31.4 130 31.4 130 37.8 130 C 55.5 130 64.7 136.6 60.6 146.4 C 56.0 157.4 37.1 158.6 23.4 148.8 C 20.4 146.6 17.5 145.2 17.0 145.6 C 2.4 161.5 -1.1 168.8 3.8 173.0 C 27.3 193.2 69.4 187.8 86.0 162.5 C 87.8 159.7 87.8 159.7 89.3 163.1 C 101.0 190.6 145.5 192.4 168.6 166.4 C 170.8 163.9 170.8 163.9 173.3 168.3 C 185.8 189.5 221.0 191.5 241.3 172.2 C 267.3 147.3 273.3 80.7 251.1 63.1 C 221.8 39.9 182.7 60.4 170.5 105.3 C 168.9 111.1 168.9 111.1 165.2 107.9 C 156.3 100.0 139.6 97.0 128.3 101.3 C 123.1 103.2 123.1 103.0 127.5 97.0 C 135.7 85.8 149.8 81.4 163.9 85.6 C 166.8 86.4 169.4 86.9 169.7 86.6 C 171.2 85.1 181.0 61.4 180.6 60.3 C 178.8 55.8 149.8 53.5 137.5 56.9 M 282.9 57.1 C 277.8 61.1 269.2 61.6 262.8 58.3 C 259.3 56.6 259.3 57.4 262.6 61.2 C 268.2 68.0 274 84.1 274 93.2 C 274 102.0 279.5 90.0 284.6 70.1 C 288.3 55.9 287.9 53.2 282.9 57.1 M 214.3 85.9 C 202.3 93.2 194.8 143.7 204.2 153.7 C 216.0 166.3 230.2 143.6 231.7 109.5 C 232.7 87.5 226.2 78.7 214.3 85.9 M 120.3 126.5 C 108.8 131.5 117.9 156.0 131.3 156.0 C 136.0 156.0 144.9 147.8 145.2 143.2 C 146.2 128.5 134.2 120.4 120.3 126.5 M 173 196.1 C 87.6 276.5 4.5 276.3 21.6 195.8 C 23.1 188.8 19.8 193.9 17.0 202.8 C -15.1 306.3 90.4 308.5 195.8 206.6 C 207.8 194.9 207.6 195.5 200.0 194.7 C 194.9 194.1 188.6 192.4 182 189.7 C 181.0 189.3 177.9 191.5 173 196.1"/>
            <path fill="#cc3300" fill-rule="evenodd" d="M 266.6 26.0 C 257.5 28.9 253.4 43.0 259.8 49.8 C 270.2 61.1 287.0 55.4 287.0 40.6 C 287.0 29.8 277.1 22.7 266.6 26.0"/>
          </svg>
          GetSafe 360 AI
        </h1>
        <p><?php
          /* translators: %s: plugin version number. */
          printf(esc_html__('Version %s', 'getsafe-360-ai'), esc_html(self::VERSION));
        ?></p>

        <?php if (!$is_connected): ?>
          <!-- NOT CONNECTED STATE -->
          <div class="getsafe360-card">
            <h2><?php esc_html_e('Connect Your WordPress Site', 'getsafe-360-ai'); ?></h2>
            <p><?php esc_html_e('Link this WordPress site to your GetSafe 360 AI dashboard for automated security scanning, performance monitoring, and AI-powered site repairs.', 'getsafe-360-ai'); ?></p>

            <div class="getsafe360-help">
              <strong><?php esc_html_e('How to connect:', 'getsafe-360-ai'); ?></strong>
              <ol style="margin: 8px 0 0 20px;">
                <li><?php echo wp_kses(sprintf(
                  /* translators: %1$s and %2$s: opening and closing <strong> tags. */
                  __('Log in to your %1$sGetSafe 360 AI dashboard%2$s', 'getsafe-360-ai'),
                  '<strong>', '</strong>'
                ), self::INLINE_HTML); ?></li>
                <li><?php echo wp_kses(sprintf(
                  /* translators: %1$s, %3$s: opening <strong> tags; %2$s, %4$s: closing tags. */
                  __('Click %1$s"Add Site"%2$s or %3$s"Generate Pairing Code"%4$s', 'getsafe-360-ai'),
                  '<strong>', '</strong>', '<strong>', '</strong>'
                ), self::INLINE_HTML); ?></li>
                <li><?php echo wp_kses(sprintf(
                  /* translators: %1$s and %2$s: opening and closing <strong> tags. */
                  __('Copy the %1$s6-digit code%2$s', 'getsafe-360-ai'),
                  '<strong>', '</strong>'
                ), self::INLINE_HTML); ?></li>
                <li><?php echo wp_kses(sprintf(
                  /* translators: %1$s and %2$s: opening and closing <strong> tags. */
                  __('Paste it below and click %1$s"Connect"%2$s', 'getsafe-360-ai'),
                  '<strong>', '</strong>'
                ), self::INLINE_HTML); ?></li>
              </ol>
            </div>

            <form method="post" style="margin-top: 20px;">
              <?php wp_nonce_field('getsafe360_connect'); ?>
              <p><label for="pair_code"><strong><?php esc_html_e('Enter Pairing Code:', 'getsafe-360-ai'); ?></strong></label></p>
              <p>
                <input
                  type="text"
                  name="pair_code"
                  id="pair_code"
                  class="getsafe360-code-input"
                  placeholder="000000"
                  maxlength="6"
                  pattern="\d{6}"
                  required
                  autocomplete="off"
                  value="<?php echo esc_attr($prefill_code); ?>"
                  <?php if ($prefill_code): ?> autofocus<?php endif; ?>
                />
              </p>
              <p>
                <label>
                  <input type="checkbox" name="gs360_auto_apply" value="1" />
                  <?php esc_html_e('Let GetSafe 360 AI apply security fixes and clean-ups I choose in my dashboard (such as removing unused plugins and themes) without waiting for my approval here. I can switch this off at any time. Security fixes can be undone; deleted plugins and themes cannot.', 'getsafe-360-ai'); ?>
                </label>
              </p>
              <p>
                <button type="submit" class="getsafe360-btn-primary">
                  <span class="dashicons dashicons-admin-links" style="margin-top: 4px;"></span>
                  <?php esc_html_e('Connect to GetSafe 360 AI', 'getsafe-360-ai'); ?>
                </button>
              </p>
            </form>

            <p style="margin-top: 16px; padding-top: 16px; border-top: 1px solid #ddd; color: #666; font-size: 13px;">
              <?php printf(
                /* translators: %s: this site's URL. */
                esc_html__('Note: The pairing code expires in 10 minutes. Make sure you generated the code for this exact site URL: %s', 'getsafe-360-ai'),
                '<code>' . esc_html(get_site_url()) . '</code>'
              ); ?>
            </p>
          </div>

        <?php else: ?>
          <!-- CONNECTED STATE -->
          <div class="getsafe360-card">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
              <div>
                <h2 style="margin: 0;"><?php esc_html_e('Connection Status', 'getsafe-360-ai'); ?></h2>
                <?php $platform = $this->platform_status($opt); ?>
                <p style="margin: 8px 0 0 0;">
                  <?php if ($platform === 'unknown'): ?>
                    <span class="getsafe360-status disconnected">
                      <span class="dashicons dashicons-warning" style="margin-top: 2px;"></span>
                      <?php esc_html_e('Not recognised', 'getsafe-360-ai'); ?>
                    </span>
                  <?php elseif ($platform === 'unreachable'): ?>
                    <span class="getsafe360-status unverified">
                      <span class="dashicons dashicons-clock" style="margin-top: 2px;"></span>
                      <?php esc_html_e('Connected (not verified just now)', 'getsafe-360-ai'); ?>
                    </span>
                  <?php else: ?>
                    <span class="getsafe360-status connected">
                      <span class="dashicons dashicons-yes-alt" style="margin-top: 2px;"></span>
                      <?php esc_html_e('Connected', 'getsafe-360-ai'); ?>
                    </span>
                  <?php endif; ?>
                </p>
              </div>
            </div>

            <?php if ($platform === 'unknown'): ?>
              <div class="notice notice-error inline" style="margin: 0 0 16px 0;">
                <p><?php esc_html_e('GetSafe 360 AI no longer knows this site ID. The site may have been removed from your dashboard, or it was connected to another account. Disconnect below, then connect again with a new pairing code.', 'getsafe-360-ai'); ?></p>
              </div>
            <?php endif; ?>

            <table class="form-table" role="presentation">
              <tbody>
                <tr>
                  <th scope="row"><?php esc_html_e('Site ID', 'getsafe-360-ai'); ?></th>
                  <td><code><?php echo esc_html(isset($opt['site_id']) ? $opt['site_id'] : ''); ?></code></td>
                </tr>
                <tr>
                  <th scope="row"><?php esc_html_e('Connected Since', 'getsafe-360-ai'); ?></th>
                  <td><?php
                    /* translators: PHP date format for "connected since" display. See https://www.php.net/date */
                    echo esc_html(wp_date(__('F j, Y \a\t g:i a', 'getsafe-360-ai'), isset($opt['connected_at']) ? (int) $opt['connected_at'] : time()));
                  ?></td>
                </tr>
                <tr>
                  <th scope="row"><?php esc_html_e('WordPress Version', 'getsafe-360-ai'); ?></th>
                  <td><?php echo esc_html(get_bloginfo('version')); ?></td>
                </tr>
                <tr>
                  <th scope="row"><?php esc_html_e('Plugin Version', 'getsafe-360-ai'); ?></th>
                  <td><?php echo esc_html(self::VERSION); ?></td>
                </tr>
                <tr>
                  <th scope="row"><?php esc_html_e('Site URL', 'getsafe-360-ai'); ?></th>
                  <td><code><?php echo esc_html(get_site_url()); ?></code></td>
                </tr>
              </tbody>
            </table>

            <div style="margin-top: 20px; padding-top: 20px; border-top: 1px solid #ddd;">
              <button
                type="button"
                class="getsafe360-btn-danger"
                onclick="document.getElementById('disconnect-confirm').style.display='block'; this.style.display='none';"
              >
                <span class="dashicons dashicons-dismiss" style="margin-top: 2px;"></span>
                <?php esc_html_e('Disconnect Site', 'getsafe-360-ai'); ?>
              </button>

              <div id="disconnect-confirm" class="getsafe360-disconnect-confirm">
                <p><strong>⚠️ <?php esc_html_e('Are you sure?', 'getsafe-360-ai'); ?></strong></p>
                <p><?php esc_html_e('Disconnecting will stop all automated scans and monitoring for this site. You can reconnect anytime using a new pairing code.', 'getsafe-360-ai'); ?></p>
                <form method="post" style="display: inline-block; margin-right: 8px;">
                  <?php wp_nonce_field('getsafe360_disconnect'); ?>
                  <input type="hidden" name="disconnect" value="1" />
                  <button type="submit" class="getsafe360-btn-danger">
                    <?php esc_html_e('Yes, Disconnect', 'getsafe-360-ai'); ?>
                  </button>
                </form>
                <button
                  type="button"
                  class="button"
                  onclick="document.getElementById('disconnect-confirm').style.display='none'; document.querySelector('.getsafe360-btn-danger').style.display='inline-block';"
                >
                  <?php esc_html_e('Cancel', 'getsafe-360-ai'); ?>
                </button>
              </div>
            </div>
          </div>

          <div class="getsafe360-card" style="margin-top: 20px;">
            <h2 style="margin-top: 0;"><?php esc_html_e('Security fixes', 'getsafe-360-ai'); ?></h2>
            <form method="post">
              <?php wp_nonce_field('getsafe360_auto_apply'); ?>
              <input type="hidden" name="gs360_auto_apply_save" value="1" />
              <p>
                <label>
                  <input type="checkbox" name="gs360_auto_apply" value="1" <?php checked($this->auto_apply_enabled()); ?> />
                  <?php esc_html_e('Apply security fixes and clean-ups from GetSafe 360 AI automatically', 'getsafe-360-ai'); ?>
                </label>
              </p>
              <p class="description"><?php esc_html_e('When this is off, each change waits here for your approval. When it is on, they are applied straight away. Security fixes can be undone under Applied changes; deleted plugins and themes cannot be restored.', 'getsafe-360-ai'); ?></p>
              <p><button type="submit" class="button"><?php esc_html_e('Save', 'getsafe-360-ai'); ?></button></p>
            </form>
          </div>

        <?php endif; ?>

        <?php $this->render_owner_changes(); ?>

        <?php if ($this->is_connected()) { $this->render_whats_next(); } ?>

        <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #ddd; color: #666; font-size: 12px;">
          <p>
            <strong><?php esc_html_e('Need Help?', 'getsafe-360-ai'); ?></strong>
            <?php echo wp_kses(sprintf(
              /* translators: %1$s and %2$s wrap the link to the documentation, %3$s and %4$s the link to support. */
              __('Visit our %1$sdocumentation%2$s or %3$scontact support%4$s.', 'getsafe-360-ai'),
              '<a href="https://www.getsafe360.ai/docs/wordpress-connector" target="_blank" rel="noopener noreferrer">',
              '</a>',
              '<a href="https://www.getsafe360.ai/support" target="_blank" rel="noopener noreferrer">',
              '</a>'
            ), self::INLINE_HTML); ?>
          </p>
        </div>
      </div>
    <?php
  }

  /** One approve/dismiss/undo button, posted back to this page with a nonce. */
  private function decision_button($decision, $id, $label, $class) {
    ?>
    <form method="post" style="display: inline-block; margin: 0 6px 0 0;">
      <?php wp_nonce_field('getsafe360_decision'); ?>
      <input type="hidden" name="gs360_decision" value="<?php echo esc_attr($decision); ?>" />
      <input type="hidden" name="gs360_id" value="<?php echo esc_attr($id); ?>" />
      <button type="submit" class="<?php echo esc_attr($class); ?>"><?php echo esc_html($label); ?></button>
    </form>
    <?php
  }

  /** Where to go next; shown last, below the security changes. */
  private function render_whats_next() {
    ?>
      <div class="getsafe360-next">
        <strong>✨ <?php esc_html_e("What's Next?", 'getsafe-360-ai'); ?></strong>
        <ul style="margin: 8px 0 0 20px;">
          <li><?php echo wp_kses(sprintf(
            /* translators: %1$s and %2$s: opening and closing <strong> tags. */
            __('Visit your %1$sGetSafe 360 AI dashboard%2$s to run security scans', 'getsafe-360-ai'),
            '<strong>', '</strong>'
          ), self::INLINE_HTML); ?></li>
          <li><?php echo wp_kses(sprintf(
            /* translators: %1$s and %2$s: opening and closing <strong> tags. */
            __('Enable %1$sAI-powered automatic repairs%2$s for common issues', 'getsafe-360-ai'),
            '<strong>', '</strong>'
          ), self::INLINE_HTML); ?></li>
          <li><?php echo wp_kses(sprintf(
            /* translators: %1$s and %2$s: opening and closing <strong> tags. */
            __('Set up %1$sscheduled scans%2$s to monitor your site 24/7', 'getsafe-360-ai'),
            '<strong>', '</strong>'
          ), self::INLINE_HTML); ?></li>
          <li><?php echo wp_kses(sprintf(
            /* translators: %1$s and %2$s: opening and closing <strong> tags. */
            __('View detailed %1$sperformance reports%2$s and recommendations', 'getsafe-360-ai'),
            '<strong>', '</strong>'
          ), self::INLINE_HTML); ?></li>
        </ul>
      </div>
    <?php
  }

  /** Security changes proposed by GetSafe 360 AI that wait for approval, and recent changes that can be undone. */
  private function render_owner_changes() {
    $pending = $this->get_pending_actions();
    $changes = array_filter($this->get_local_changes(), function ($change) { return !empty($change['rollback']); });

    if (!empty($pending)) {
      ?>
      <div class="getsafe360-card">
        <h2><?php esc_html_e('Waiting for your approval', 'getsafe-360-ai'); ?></h2>
        <p><?php esc_html_e('GetSafe 360 AI proposes these security changes. Nothing changes on your site until you apply them here.', 'getsafe-360-ai'); ?></p>
        <?php foreach (array_reverse($pending, true) as $id => $item):
          $description = $this->describe_proposal($item['type'], $item['payload']); ?>
          <div style="border-top: 1px solid #eee; padding: 12px 0;">
            <p style="margin: 0 0 6px;"><strong><?php echo esc_html($description['title']); ?></strong>
              <span style="color: #666; font-size: 12px;">&middot; <?php echo esc_html(wp_date(get_option('date_format') . ' ' . get_option('time_format'), (int) $item['receivedAt'])); ?></span></p>
            <?php foreach ($description['details'] as $line): ?>
              <p style="margin: 0 0 4px;"><code style="word-break: break-all;"><?php echo esc_html($line); ?></code></p>
            <?php endforeach; ?>
            <p style="margin: 8px 0 0;">
              <?php
                $this->decision_button('apply', $id, __('Apply', 'getsafe-360-ai'), 'button button-primary');
                $this->decision_button('dismiss', $id, __('Dismiss', 'getsafe-360-ai'), 'button');
              ?>
            </p>
          </div>
        <?php endforeach; ?>
      </div>
      <?php
    }

    if (!empty($changes)) {
      ?>
      <div class="getsafe360-card">
        <h2><?php esc_html_e('Recent security changes', 'getsafe-360-ai'); ?></h2>
        <?php foreach (array_reverse($changes, true) as $id => $change): ?>
          <div style="border-top: 1px solid #eee; padding: 10px 0; display: flex; justify-content: space-between; align-items: center; gap: 12px;">
            <span><strong><?php echo esc_html($change['title']); ?></strong>
              <span style="color: #666; font-size: 12px;">&middot; <?php echo esc_html(wp_date(get_option('date_format') . ' ' . get_option('time_format'), (int) $change['appliedAt'])); ?></span></span>
            <?php $this->decision_button('undo', $id, __('Undo', 'getsafe-360-ai'), 'button'); ?>
          </div>
        <?php endforeach; ?>
      </div>
      <?php
    }
  }

  // ---------- REST routes ----------

  public function filter_xmlrpc_enabled($enabled) {
    $state = $this->get_action_state();
    if (!empty($state['disableXmlRpc'])) {
      return false;
    }

    return $enabled;
  }

  public function filter_rest_endpoints($endpoints) {
    $state = $this->get_action_state();
    if (empty($state['blockUserEnumeration']) || !is_array($endpoints)) {
      return $endpoints;
    }

    // Only hide users from anonymous visitors: the block editor and other
    // logged-in tooling call /wp/v2/users and /wp/v2/users/me.
    if (is_user_logged_in()) {
      return $endpoints;
    }

    $keys_to_remove = [
      '/wp/v2/users',
      '/wp/v2/users/(?P<id>[\d]+)',
      '/wp/v2/users/me',
    ];

    foreach ($keys_to_remove as $key) {
      if (isset($endpoints[$key])) {
        unset($endpoints[$key]);
      }
    }

    return $endpoints;
  }

  public function block_author_enumeration() {
    $state = $this->get_action_state();
    if (empty($state['blockUserEnumeration'])) {
      return;
    }

    // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- reads the public ?author= probe in order to block it; no state changes.
    $author_probe = isset($_GET['author']) ? sanitize_text_field(wp_unslash($_GET['author'])) : '';
    if ($author_probe !== '' && ctype_digit($author_probe)) {
      status_header(403);
      nocache_headers();
      wp_die(
        esc_html__('Author enumeration blocked by GetSafe 360 AI.', 'getsafe-360-ai'),
        esc_html__('Forbidden', 'getsafe-360-ai'),
        ['response' => 403]
      );
    }
  }

  /** Locks the theme/plugin file editor, like DISALLOW_FILE_EDIT, without touching wp-config.php. */
  public function filter_file_editor_caps($caps, $cap) {
    if (!in_array($cap, ['edit_themes', 'edit_plugins', 'edit_files'], true)) {
      return $caps;
    }
    $state = $this->get_action_state();
    if (empty($state['disableFileEditor'])) {
      return $caps;
    }
    $caps[] = 'do_not_allow';
    return $caps;
  }

  // ---------- security headers ----------

  /**
   * Allowlisted headers and the values accepted for each. Anything else is
   * rejected, so the SaaS can never inject arbitrary headers.
   */
  const CSP_DIRECTIVES = [
    'default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src', 'media-src',
    'frame-src', 'worker-src', 'manifest-src', 'object-src', 'base-uri', 'form-action',
    'frame-ancestors', 'upgrade-insecure-requests', 'report-uri',
  ];

  /** CSP reports may only go to GetSafe 360, never to a third party. */
  private function csp_report_hosts() {
    $hosts = ['getsafe360.ai', 'www.getsafe360.ai'];
    $api = wp_parse_url($this->api_base(), PHP_URL_HOST);
    if ($api) {
      $hosts[] = strtolower($api);
    }
    return $hosts;
  }

  private function is_csp_source($token) {
    static $keywords = ["'self'", "'none'", "'unsafe-inline'", "'unsafe-eval'", "'strict-dynamic'", "'unsafe-hashes'", "'wasm-unsafe-eval'", "'report-sample'"];
    static $schemes = ['https:', 'http:', 'data:', 'blob:', 'wss:', 'ws:', 'mediastream:'];
    return $token === '*'
      || in_array($token, $keywords, true)
      || in_array($token, $schemes, true)
      || preg_match("#^'sha(256|384|512)-[A-Za-z0-9+/]+=*'$#", $token)
      || preg_match('#^(?:(?:https?|wss?)://)?(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::(?:\d{1,5}|\*))?(?:/[A-Za-z0-9._~/-]*)?$#i', $token);
  }

  /** Known directives once each, valid sources, a default-src, reports only to GetSafe 360, at most 4 KB. */
  private function sanitize_csp($value) {
    if ($value === '' || strlen($value) > 4096 || preg_match('/[\x00-\x1f\x7f,]/', $value)) {
      return null;
    }
    $seen = [];
    foreach (explode(';', $value) as $part) {
      $tokens = preg_split('/\s+/', trim($part), -1, PREG_SPLIT_NO_EMPTY);
      if (empty($tokens)) {
        continue;
      }
      $name = strtolower(array_shift($tokens));
      if (!in_array($name, self::CSP_DIRECTIVES, true) || isset($seen[$name])) {
        return null;
      }
      $seen[$name] = true;
      if ($name === 'upgrade-insecure-requests') {
        if (!empty($tokens)) {
          return null;
        }
        continue;
      }
      if (empty($tokens)) {
        return null;
      }
      if ($name === 'report-uri') {
        $parts = count($tokens) === 1 ? wp_parse_url($tokens[0]) : false;
        if (!$parts || (isset($parts['scheme']) ? $parts['scheme'] : '') !== 'https'
          || !in_array(strtolower(isset($parts['host']) ? $parts['host'] : ''), $this->csp_report_hosts(), true)) {
          return null;
        }
        continue;
      }
      foreach ($tokens as $token) {
        if (!$this->is_csp_source($token)) {
          return null;
        }
      }
    }
    return isset($seen['default-src']) ? $value : null;
  }

  private function sanitize_security_header($name, $value) {
    $value = trim((string) $value);
    switch ($name) {
      case 'Content-Security-Policy':
      case 'Content-Security-Policy-Report-Only':
        return $this->sanitize_csp($value);
      case 'Strict-Transport-Security':
        return preg_match('/^max-age=\d{1,9}(; ?includeSubDomains)?(; ?preload)?$/i', $value) ? $value : null;
      case 'X-Content-Type-Options':
        return strtolower($value) === 'nosniff' ? 'nosniff' : null;
      case 'X-Frame-Options':
        $upper = strtoupper($value);
        return in_array($upper, ['DENY', 'SAMEORIGIN'], true) ? $upper : null;
      case 'Referrer-Policy':
        $allowed = [
          'no-referrer', 'no-referrer-when-downgrade', 'origin', 'origin-when-cross-origin',
          'same-origin', 'strict-origin', 'strict-origin-when-cross-origin',
        ];
        return in_array(strtolower($value), $allowed, true) ? strtolower($value) : null;
      default:
        return null;
    }
  }

  private function is_connected() {
    $opt = get_option(self::OPTION, []);
    return is_array($opt) && !empty($opt['site_token']);
  }

  /** A policy without its report-uri directive. */
  private function strip_csp_reporting($value) {
    $parts = array_filter(array_map('trim', explode(';', $value)), function ($part) {
      return $part !== '' && stripos($part, 'report-uri') !== 0;
    });
    return implode('; ', $parts);
  }

  /**
   * On disconnect: removes everything that would make visitors' browsers keep
   * reporting to GetSafe 360 AI (the report-only test, and the report-uri of an
   * active policy, which itself stays in force).
   */
  private function remove_csp_reporting() {
    $headers = $this->get_security_headers();
    unset($headers['Content-Security-Policy-Report-Only']);
    if (isset($headers['Content-Security-Policy'])) {
      $headers['Content-Security-Policy'] = $this->strip_csp_reporting((string) $headers['Content-Security-Policy']);
    }
    update_option(self::SECURITY_HEADERS_OPTION, $headers, false);
  }

  private function get_security_headers() {
    $headers = get_option(self::SECURITY_HEADERS_OPTION, []);
    return is_array($headers) ? $headers : [];
  }

  public function send_security_headers() {
    if (headers_sent()) {
      return;
    }
    $connected = $this->is_connected();
    foreach ($this->get_security_headers() as $name => $value) {
      // HSTS over plain HTTP is ignored by browsers and misleading in reports.
      if ($name === 'Strict-Transport-Security' && !is_ssl()) {
        continue;
      }
      // Without a connection, browsers must not send reports to GetSafe 360 AI:
      // the report-only test is dropped and an active policy loses its report-uri.
      if (!$connected && $name === 'Content-Security-Policy-Report-Only') {
        continue;
      }
      if (!$connected && $name === 'Content-Security-Policy') {
        $value = $this->strip_csp_reporting((string) $value);
      }
      $clean = $this->sanitize_security_header($name, $value);
      if ($clean !== null) {
        header($name . ': ' . $clean);
      }
    }
  }

  /**
   * Apply a set_security_headers action. `headers` maps header name to value
   * (null removes it). With `replace`, the stored set is replaced wholesale,
   * which is how rollback restores the previous configuration exactly.
   * Validation is all-or-nothing: one rejected header changes nothing.
   */
  private function apply_security_headers_action($action_id, $payload) {
    $previous = $this->get_security_headers();
    $requested = isset($payload['headers']) && is_array($payload['headers']) ? $payload['headers'] : [];
    $replace = !empty($payload['replace']);
    $next = $replace ? [] : $previous;
    $rejected = [];
    // Undo restores only the headers this run touched (1.10), so independent runs
    // (e.g. security headers, then a CSP test) can be undone in any order.
    $restore = [];

    foreach ($requested as $name => $value) {
      $name = sanitize_text_field((string) $name);
      $restore[$name] = array_key_exists($name, $previous) ? $previous[$name] : null;
      if ($value === null) {
        unset($next[$name]);
        continue;
      }
      $clean = $this->sanitize_security_header($name, $value);
      if ($clean === null) {
        $rejected[] = $name;
        continue;
      }
      $next[$name] = $clean;
    }

    if (!empty($rejected)) {
      return [
        'id' => $action_id,
        'type' => 'set_security_headers',
        'status' => 'failed',
        'message' => 'Rejected header(s): ' . implode(', ', $rejected) . '. Nothing was changed.',
        'state' => ['securityHeaders' => $previous],
        'rollback' => null,
      ];
    }

    update_option(self::SECURITY_HEADERS_OPTION, $next, false);

    return [
      'id' => $action_id,
      'type' => 'set_security_headers',
      'status' => 'applied',
      'message' => sprintf('%d security header(s) configured.', count($next)),
      'state' => ['securityHeaders' => $next],
      'rollback' => [
        'id' => $action_id . '-rollback',
        'type' => 'set_security_headers',
        'payload' => $replace
          // Undoing a wholesale replace (pre-1.10 rollbacks) restores the whole previous set.
          ? ['replace' => true, 'headers' => empty($previous) ? new \stdClass() : $previous]
          : ['headers' => empty($restore) ? new \stdClass() : $restore],
      ],
    ];
  }

  // ---------- 1.7 actions ----------

  private function wp_config_path() {
    $path = ABSPATH . 'wp-config.php';
    if (!file_exists($path)) {
      $path = dirname(ABSPATH) . '/wp-config.php';
    }
    return file_exists($path) ? $path : null;
  }

  /** Which permission bits PHP itself reads wp-config.php through: 'owner', 'group', 'other', or null if unknown. */
  private function config_reader_class($path) {
    if (!function_exists('posix_geteuid')) {
      return null;
    }
    $owner = @fileowner($path);
    $group = @filegroup($path);
    if ($owner === false || $group === false) {
      return null;
    }
    if ($owner === posix_geteuid()) {
      return 'owner';
    }
    $groups = function_exists('posix_getgroups') ? (array) posix_getgroups() : [];
    $groups[] = posix_getegid();
    return in_array($group, $groups, true) ? 'group' : 'other';
  }

  /**
   * set_config_permissions: `mode: "tighten"` removes the "others" and execute
   * bits; an explicit octal `mode` (rollback) restores a previous value. The
   * read bit PHP depends on is never removed, and wp-config.php is never made
   * world-writable.
   */
  private function apply_config_permissions_action($action_id, $payload) {
    $type = 'set_config_permissions';
    $path = $this->wp_config_path();
    if (!$path) {
      return $this->action_result($action_id, $type, 'failed', 'wp-config.php was not found. Nothing was changed.');
    }
    clearstatcache(true, $path);
    $perms = @fileperms($path);
    if ($perms === false) {
      return $this->action_result($action_id, $type, 'failed', 'The permissions of wp-config.php could not be read. Nothing was changed.');
    }
    $current = $perms & 0777;

    $mode = isset($payload['mode']) ? (string) $payload['mode'] : 'tighten';
    if ($mode === 'tighten') {
      $target = $current & ~0007 & ~0111;
    } elseif (preg_match('/^0?[0-7]{3}$/', $mode)) {
      $target = octdec($mode);
    } else {
      return $this->action_result($action_id, $type, 'failed', 'Unsupported permission mode. Nothing was changed.');
    }
    if ($target & 0002) {
      return $this->action_result($action_id, $type, 'failed', 'wp-config.php must never be world-writable. Nothing was changed.');
    }

    $reader = $this->config_reader_class($path);
    $needs = ['owner' => 0400, 'group' => 0040, 'other' => 0004];
    if ($reader === null) {
      return $this->action_result($action_id, $type, 'failed', 'Could not tell which account PHP uses to read wp-config.php, so its permissions were left unchanged. Ask your host to set them to 640.');
    }
    if (($target & $needs[$reader]) === 0) {
      return $this->action_result($action_id, $type, 'failed', 'PHP reads wp-config.php through the "others" permission on this server; removing it would take the site offline. Ask your host to set the file to 640 with the PHP user as owner or group.');
    }

    $state = ['wpConfigMode' => sprintf('%04o', $target)];
    // A world-writable original is not worth restoring.
    $rollback = ($current & 0002) ? null : [
      'id' => $action_id . '-rollback',
      'type' => $type,
      'payload' => ['mode' => sprintf('%04o', $current)],
    ];
    if ($target === $current) {
      return $this->action_result($action_id, $type, 'applied', sprintf('wp-config.php already has permissions %04o.', $current), $state, $rollback);
    }
    // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_chmod -- owner-approved permission fix for wp-config.php, verified and reverted below.
    if (!@chmod($path, $target)) {
      return $this->action_result($action_id, $type, 'failed', 'The server did not allow changing the permissions of wp-config.php. Nothing was changed.');
    }
    clearstatcache(true, $path);
    $after = @fileperms($path);
    if ($after === false || ($after & 0777) !== $target) {
      @chmod($path, $current); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_chmod -- reverts the change above.
      return $this->action_result($action_id, $type, 'failed', 'The permission change did not take effect and was reverted.');
    }

    return $this->action_result(
      $action_id, $type, 'applied',
      sprintf('wp-config.php permissions changed from %04o to %04o.', $current, $target),
      $state, $rollback
    );
  }

  private function is_privileged_role($role_name) {
    $role = get_role($role_name);
    if (!$role) {
      return true;
    }
    foreach (self::PRIVILEGED_CAPS as $cap) {
      if ($role->has_cap($cap)) {
        return true;
      }
    }
    return false;
  }

  /**
   * set_default_role: the role new registrations receive. Only roles without
   * administrative capabilities are accepted, so this action can close the
   * "anyone can register as administrator" hole but never open it; for the
   * same reason, replacing a privileged default role cannot be undone.
   */
  private function apply_default_role_action($action_id, $payload) {
    $type = 'set_default_role';
    $previous = (string) get_option('default_role', 'subscriber');
    $role = isset($payload['role']) ? sanitize_key($payload['role']) : '';
    if ($role === '' || $this->is_privileged_role($role)) {
      return $this->action_result($action_id, $type, 'failed', 'Only an existing role without administrative capabilities can be the default role. Nothing was changed.', ['defaultRole' => $previous]);
    }

    update_option('default_role', $role);
    $rollback = $this->is_privileged_role($previous) ? null : [
      'id' => $action_id . '-rollback',
      'type' => $type,
      'payload' => ['role' => $previous],
    ];
    return $this->action_result($action_id, $type, 'applied', sprintf('New users now get the "%s" role.', $role), ['defaultRole' => $role], $rollback);
  }

  /** Loads the WordPress admin helpers the auto-update checks need (also in REST requests). */
  private function load_update_helpers() {
    foreach (['wp-admin/includes/plugin.php', 'wp-admin/includes/class-wp-automatic-updater.php', 'wp-admin/includes/update.php'] as $file) {
      if (file_exists(ABSPATH . $file)) {
        require_once ABSPATH . $file;
      }
    }
  }

  /** True when WordPress's background updater is switched off (constants, DISALLOW_FILE_MODS, filters). */
  private function auto_updater_disabled() {
    $this->load_update_helpers();
    if (!class_exists('WP_Automatic_Updater')) {
      return null;
    }
    $updater = new \WP_Automatic_Updater();
    return (bool) $updater->is_disabled();
  }

  private function plugin_auto_updates_allowed() {
    $this->load_update_helpers();
    return function_exists('wp_is_auto_update_enabled_for_type') ? (bool) wp_is_auto_update_enabled_for_type('plugin') : null;
  }

  private function plugin_file_list($values) {
    $clean = [];
    foreach ((array) $values as $value) {
      if (is_string($value) && preg_match('#^[A-Za-z0-9._/-]+\.php$#', $value) && strpos($value, '..') === false) {
        $clean[] = $value;
      }
    }
    return array_values(array_unique($clean));
  }

  // phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- counts and cleanup on core tables need live results; there is no WordPress API for them.
  private function count_expired_transients() {
    global $wpdb;
    $count = $wpdb->get_var($wpdb->prepare(
      "SELECT COUNT(*) FROM {$wpdb->options} WHERE option_name LIKE %s AND option_value < %d",
      $wpdb->esc_like('_transient_timeout_') . '%',
      time()
    ));
    return $count === null ? null : (int) $count;
  }

  /** Revisions beyond the newest REVISIONS_KEEP per post; autosaves are left alone. */
  private function count_excess_revisions() {
    global $wpdb;
    $count = $wpdb->get_var($wpdb->prepare(
      "SELECT COALESCE(SUM(GREATEST(c - %d, 0)), 0) FROM (
         SELECT COUNT(*) AS c FROM {$wpdb->posts}
         WHERE post_type = 'revision' AND post_name NOT LIKE %s
         GROUP BY post_parent
       ) AS per_post",
      self::REVISIONS_KEEP,
      '%' . $wpdb->esc_like('-autosave') . '%'
    ));
    return $count === null ? null : (int) $count;
  }

  /**
   * Deletes revisions beyond the newest $keep per post until $deadline. Works
   * post by post in bounded batches (never loads every revision at once), so
   * revision-heavy sites make progress on every run.
   */
  private function trim_revisions($keep, $deadline) {
    global $wpdb;
    $not_autosave = '%' . $wpdb->esc_like('-autosave') . '%';
    $deleted = 0;

    while (microtime(true) < $deadline) {
      $parents = $wpdb->get_col($wpdb->prepare(
        "SELECT post_parent FROM {$wpdb->posts}
         WHERE post_type = 'revision' AND post_name NOT LIKE %s
         GROUP BY post_parent HAVING COUNT(*) > %d LIMIT 100",
        $not_autosave,
        $keep
      ));
      if (empty($parents)) {
        break;
      }

      $deleted_in_page = 0;
      foreach ($parents as $parent) {
        if (microtime(true) > $deadline) {
          break 2;
        }
        // Everything after the newest $keep of this post, at most 500 per step.
        $ids = $wpdb->get_col($wpdb->prepare(
          "SELECT ID FROM {$wpdb->posts}
           WHERE post_type = 'revision' AND post_parent = %d AND post_name NOT LIKE %s
           ORDER BY post_date DESC, ID DESC LIMIT %d, 500",
          (int) $parent,
          $not_autosave,
          $keep
        ));
        foreach (array_chunk(array_map('intval', $ids), 200) as $chunk) {
          $in = implode(',', array_fill(0, count($chunk), '%d'));
          // phpcs:disable WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds only %d placeholders.
          $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->postmeta} WHERE post_id IN ($in)", $chunk));
          $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->term_relationships} WHERE object_id IN ($in)", $chunk));
          $removed = $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->posts} WHERE ID IN ($in) AND post_type = 'revision'", $chunk));
          // phpcs:enable WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
          foreach ($chunk as $id) {
            clean_post_cache($id);
          }
          $deleted_in_page += is_int($removed) ? $removed : 0;
        }
      }

      $deleted += $deleted_in_page;
      if ($deleted_in_page === 0) {
        break; // Nothing could be deleted; do not spin until the deadline.
      }
    }

    $remaining = $this->count_excess_revisions();
    return ['deleted' => $deleted, 'remaining' => $remaining === null ? 0 : $remaining];
  }
  // phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

  /**
   * cleanup_database: removes data WordPress no longer needs. Deleted rows
   * cannot be restored, so these actions return no rollback.
   */
  private function apply_cleanup_action($action_id, $payload) {
    $type = 'cleanup_database';
    $task = isset($payload['task']) ? sanitize_key($payload['task']) : '';

    if ($task === 'expired_transients') {
      $before = $this->count_expired_transients();
      delete_expired_transients(true);
      $after = $this->count_expired_transients();
      return $this->action_result(
        $action_id, $type, 'applied',
        sprintf('%d expired transient(s) removed.', max(0, (int) $before - (int) $after)),
        ['expiredTransients' => $after]
      );
    }

    if ($task === 'revisions') {
      $result = $this->trim_revisions(self::REVISIONS_KEEP, microtime(true) + self::CLEANUP_BUDGET_SECONDS);
      $message = sprintf('%d old revision(s) removed; the newest %d per post were kept.', $result['deleted'], self::REVISIONS_KEEP);
      if ($result['remaining'] > 0) {
        $message .= sprintf(' %d more remain; run the cleanup again.', $result['remaining']);
      }
      return $this->action_result($action_id, $type, 'applied', $message, ['revisionsRemovable' => $result['remaining']]);
    }

    return $this->action_result($action_id, $type, 'failed', 'Unsupported cleanup task. Nothing was changed.');
  }

  // ---------- 1.9 core file integrity ----------

  /** Diffs sent to the SaaS are capped; they are reviewed, never stored long-term. */
  const CORE_DIFF_MAX_BYTES = 20000;
  const CORE_FILE_MAX_BYTES = 1048576;
  const CORE_SCAN_BUDGET_SECONDS = 8.0;

  /**
   * Official checksums for this WordPress version, cached for a day. With a
   * $deadline the download counts against that time budget.
   */
  private function fetch_core_checksums($deadline = null) {
    $version = get_bloginfo('version');
    $cache_key = 'getsafe360_core_sums_' . md5($version . '|' . get_locale());
    $cached = get_site_transient($cache_key);
    if (is_array($cached) && !empty($cached)) {
      return $cached;
    }
    if (!function_exists('get_core_checksums')) {
      require_once ABSPATH . 'wp-admin/includes/update.php';
    }
    $cap_timeout = function ($args, $url) use ($deadline) {
      if ($deadline !== null && strpos($url, 'api.wordpress.org/core/checksums') !== false) {
        $args['timeout'] = max(1, min((float) $args['timeout'], $deadline - microtime(true)));
      }
      return $args;
    };
    add_filter('http_request_args', $cap_timeout, 10, 2);
    try {
      foreach (array_unique([get_locale(), 'en_US']) as $locale) {
        if ($deadline !== null && $deadline - microtime(true) < 1.0) {
          return null;
        }
        $checksums = get_core_checksums($version, $locale);
        if (is_array($checksums) && !empty($checksums)) {
          set_site_transient($cache_key, $checksums, DAY_IN_SECONDS);
          return $checksums;
        }
      }
    } finally {
      remove_filter('http_request_args', $cap_timeout, 10);
    }
    return null;
  }

  /** A relative core path we may read or change: no traversal, never wp-content or wp-config.php. */
  private function is_safe_core_path($path) {
    return is_string($path)
      && preg_match('#^[A-Za-z0-9._/-]+$#', $path)
      && strpos($path, '..') === false
      // Canonical spelling only: "a/./b", "a//b" or "./a" would dodge the checksum lookup.
      && !preg_match('#(^|/)\.(/|$)|//|^/|/$#', $path)
      && strpos($path, 'wp-content/') !== 0
      && $path !== 'wp-config.php';
  }

  /** PHP files in wp-admin/ or wp-includes/ that are not part of WordPress. */
  private function is_unexpected_candidate($path) {
    return $this->is_safe_core_path($path) && preg_match('#^(wp-admin|wp-includes)/.+\.php$#', $path);
  }

  /**
   * Scans core files under a time budget. Returns ['modified' => paths,
   * 'unexpected' => paths, 'complete' => bool] or null without checksums.
   */
  private function scan_core_files($deadline, $with_modified = true) {
    $checksums = $this->fetch_core_checksums($deadline);
    if (!is_array($checksums)) {
      return null;
    }
    $modified = [];
    $complete = true;
    foreach ($with_modified ? $checksums : [] as $file => $md5) {
      if (microtime(true) > $deadline) {
        $complete = false;
        break;
      }
      if (!$this->is_safe_core_path($file)) {
        continue;
      }
      $path = ABSPATH . $file;
      if (is_file($path) && md5_file($path) !== $md5) {
        $modified[] = $file;
      }
    }

    $unexpected = [];
    foreach (['wp-admin', 'wp-includes'] as $dir) {
      if (!$complete || !is_dir(ABSPATH . $dir)) {
        continue;
      }
      $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(ABSPATH . $dir, \FilesystemIterator::SKIP_DOTS));
      foreach ($it as $file) {
        if (microtime(true) > $deadline) {
          $complete = false;
          break 2;
        }
        $rel = str_replace('\\', '/', substr($file->getPathname(), strlen(ABSPATH)));
        if ($file->isFile() && !isset($checksums[$rel]) && $this->is_unexpected_candidate($rel)) {
          $unexpected[] = $rel;
        }
      }
    }
    sort($modified);
    sort($unexpected);
    return ['modified' => $modified, 'unexpected' => $unexpected, 'complete' => $complete];
  }

  /** Downloads the official copy of a core file and checks it against the official checksum. */
  private function official_core_file($path, $checksums, $timeout = 15.0) {
    if (!isset($checksums[$path])) {
      return new \WP_Error('not_core', 'Not a WordPress core file.');
    }
    $url = 'https://core.svn.wordpress.org/tags/' . rawurlencode(get_bloginfo('version')) . '/' . implode('/', array_map('rawurlencode', explode('/', $path)));
    $response = wp_remote_get($url, ['timeout' => max(1.0, (float) $timeout)]);
    if (is_wp_error($response) || (int) wp_remote_retrieve_response_code($response) !== 200) {
      return new \WP_Error('download', sprintf('The official copy of %s could not be downloaded.', $path));
    }
    $body = wp_remote_retrieve_body($response);
    if (md5($body) !== $checksums[$path]) {
      return new \WP_Error('checksum', sprintf('The downloaded copy of %s does not match the official checksum.', $path));
    }
    return $body;
  }

  private function split_lines($text) {
    $lines = explode("\n", str_replace("\r\n", "\n", (string) $text));
    if (end($lines) === '') {
      array_pop($lines);
    }
    return $lines;
  }

  /** Unified diff (3 lines of context), capped at $max_bytes. Returns [text, truncated]. */
  private function unified_diff($old_text, $new_text, $max_bytes) {
    if (!class_exists('Text_Diff', false)) {
      require_once ABSPATH . WPINC . '/Text/Diff.php';
    }
    $diff = new \Text_Diff('auto', [$this->split_lines($old_text), $this->split_lines($new_text)]);
    $lines = [];
    foreach ($diff->getDiff() as $op) {
      if ($op instanceof \Text_Diff_Op_copy) {
        foreach ((array) $op->orig as $line) {
          $lines[] = [' ', $line];
        }
        continue;
      }
      foreach (is_array($op->orig) ? $op->orig : [] as $line) {
        $lines[] = ['-', $line];
      }
      foreach (is_array($op->final) ? $op->final : [] as $line) {
        $lines[] = ['+', $line];
      }
    }

    $count = count($lines);
    $keep = array_fill(0, $count, false);
    foreach ($lines as $i => $line) {
      if ($line[0] !== ' ') {
        for ($j = max(0, $i - 3); $j <= min($count - 1, $i + 3); $j++) {
          $keep[$j] = true;
        }
      }
    }

    $out = '';
    $old = 0;
    $new = 0;
    $i = 0;
    while ($i < $count) {
      if (!$keep[$i]) {
        $old++;
        $new++;
        $i++;
        continue;
      }
      $start_old = $old + 1;
      $start_new = $new + 1;
      $body = '';
      $old_count = 0;
      $new_count = 0;
      while ($i < $count && $keep[$i]) {
        list($kind, $text) = $lines[$i];
        $body .= $kind . $text . "\n";
        if ($kind !== '+') { $old++; $old_count++; }
        if ($kind !== '-') { $new++; $new_count++; }
        $i++;
      }
      $out .= sprintf("@@ -%d,%d +%d,%d @@\n", $start_old, $old_count, $start_new, $new_count) . $body;
      if (strlen($out) > $max_bytes) {
        return [substr($out, 0, $max_bytes), true];
      }
    }
    return [$out, false];
  }

  /** GET /core-files — paths of modified and unexpected core files (no contents). */
  public function route_core_files(\WP_REST_Request $req) {
    $scan = $this->scan_core_files(microtime(true) + self::CORE_SCAN_BUDGET_SECONDS);
    if ($scan === null) {
      return new \WP_Error('checksums_unavailable', 'Official WordPress checksums could not be loaded.', ['status' => 503]);
    }
    return [
      'success'    => true,
      'version'    => get_bloginfo('version'),
      'modified'   => $scan['modified'],
      'unexpected' => $scan['unexpected'],
      'complete'   => $scan['complete'],
    ];
  }

  /**
   * GET /core-files/diff?path=… — the changed lines of one core file against
   * the official copy, or the start of an unexpected file. Only core
   * locations; never wp-config.php or wp-content.
   */
  public function route_core_file_diff(\WP_REST_Request $req) {
    $path = (string) $req->get_param('path');
    if (!$this->is_safe_core_path($path) || !is_file(ABSPATH . $path)) {
      return new \WP_Error('invalid_path', 'Not a core file on this site.', ['status' => 400]);
    }
    $checksums = $this->fetch_core_checksums(microtime(true) + 5.0);
    if (!is_array($checksums)) {
      return new \WP_Error('checksums_unavailable', 'Official WordPress checksums could not be loaded.', ['status' => 503]);
    }
    $size = (int) @filesize(ABSPATH . $path);
    $current = $size <= self::CORE_FILE_MAX_BYTES ? (string) @file_get_contents(ABSPATH . $path) : null;

    if (isset($checksums[$path])) {
      if (md5_file(ABSPATH . $path) === $checksums[$path]) {
        return ['success' => true, 'path' => $path, 'kind' => 'unchanged', 'diff' => '', 'truncated' => false];
      }
      if ($current === null) {
        return ['success' => true, 'path' => $path, 'kind' => 'modified', 'diff' => null, 'truncated' => true, 'size' => $size];
      }
      $official = $this->official_core_file($path, $checksums);
      if (is_wp_error($official)) {
        return new \WP_Error($official->get_error_code(), $official->get_error_message(), ['status' => 502]);
      }
      list($diff, $truncated) = $this->unified_diff($official, $current, self::CORE_DIFF_MAX_BYTES);
      return ['success' => true, 'path' => $path, 'kind' => 'modified', 'diff' => $diff, 'truncated' => $truncated, 'size' => $size];
    }

    if (!$this->is_unexpected_candidate($path)) {
      return new \WP_Error('invalid_path', 'Only files in wp-admin and wp-includes can be reviewed.', ['status' => 400]);
    }
    list($diff, $truncated) = $this->unified_diff('', (string) $current, self::CORE_DIFF_MAX_BYTES);
    return ['success' => true, 'path' => $path, 'kind' => 'unexpected', 'diff' => $diff, 'truncated' => $truncated || $current === null, 'size' => $size];
  }

  /** Cached file-scan count for the audit: PHP files in wp-admin/wp-includes that are not part of WordPress. */
  private function audit_unexpected_core_files($deadline) {
    // The modified-file count has its own scan; here only the directory walk is needed.
    $scan = $this->scan_core_files($deadline, false);
    return ($scan === null || !$scan['complete']) ? null : count($scan['unexpected']);
  }

  // ---------- site audit (read-only) ----------

  const AUDIT_SCHEMA = 1;
  const AUDIT_CACHE_TTL = 43200; // 12 hours
  const AUDIT_SCAN_BUDGET_SECONDS = 4.0;

  /**
   * GET /wp-json/getsafe360/v1/audit
   *
   * Read-only health and security telemetry. Sends flags and counts only:
   * never usernames, emails, file contents or option values. Plugin slugs and
   * versions are included because outdated-plugin checks need them.
   * Pass ?refresh=1 to bypass the cached file scans.
   */
  public function route_audit(\WP_REST_Request $req) {
    $started = microtime(true);
    $refresh = (bool) $req->get_param('refresh');

    return [
      'success'     => true,
      'schema'      => self::AUDIT_SCHEMA,
      'generatedAt' => gmdate('c'),
      'core'        => $this->audit_core(),
      'security'    => $this->audit_security(),
      'plugins'     => $this->audit_plugins(),
      'themes'      => $this->audit_themes(),
      'performance' => $this->audit_performance(),
      'database'    => $this->audit_database(),
      'cron'        => $this->audit_cron(),
      'autoUpdates' => $this->audit_auto_updates(),
      'redFlags'    => $this->audit_red_flags($refresh),
      'environment' => $this->audit_environment(),
      'durationMs'  => (int) round((microtime(true) - $started) * 1000),
    ];
  }

  private function audit_core() {
    $update = get_site_transient('update_core');
    $update_available = null;
    if (is_object($update) && isset($update->updates) && is_array($update->updates)) {
      $update_available = false;
      foreach ($update->updates as $offer) {
        if (isset($offer->response) && $offer->response === 'upgrade') {
          $update_available = true;
          break;
        }
      }
    }

    return [
      'version'         => get_bloginfo('version'),
      'updateAvailable' => $update_available,
    ];
  }

  private function audit_security() {
    global $wpdb;
    $state = $this->get_action_state();

    $admins = get_users(['role' => 'administrator', 'fields' => 'ID', 'number' => 100]);
    $weak_admin_login = false;
    foreach (['admin', 'administrator'] as $login) {
      $user = get_user_by('login', $login);
      if ($user && user_can($user, 'manage_options')) {
        $weak_admin_login = true;
        break;
      }
    }

    $wp_config = $this->wp_config_path();
    $world_readable = null;
    if ($wp_config) {
      clearstatcache(true, $wp_config);
      $perms = @fileperms($wp_config);
      $world_readable = $perms === false ? null : (bool) ($perms & 0x0004);
    }

    return [
      'adminCount'           => is_array($admins) ? count($admins) : null,
      'hasAdminUsername'     => $weak_admin_login,
      'usersCanRegister'     => (bool) get_option('users_can_register'),
      'defaultRoleIsAdmin'   => get_option('default_role') === 'administrator',
      'fileEditDisabled'     => (defined('DISALLOW_FILE_EDIT') && DISALLOW_FILE_EDIT)
        || (defined('DISALLOW_FILE_MODS') && DISALLOW_FILE_MODS)
        || !empty($state['disableFileEditor']),
      'debug'                => defined('WP_DEBUG') && WP_DEBUG,
      'debugDisplay'         => defined('WP_DEBUG') && WP_DEBUG && (!defined('WP_DEBUG_DISPLAY') || WP_DEBUG_DISPLAY),
      'debugLog'             => defined('WP_DEBUG_LOG') && WP_DEBUG_LOG,
      'saltsConfigured'      => $this->audit_salts_configured(),
      'dbPrefixDefault'      => $wpdb->prefix === 'wp_',
      // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- reads the core setting.
      'xmlrpcEnabled'        => (bool) apply_filters('xmlrpc_enabled', true),
      'homeHttps'            => strpos(home_url(), 'https://') === 0,
      'adminHttps'           => defined('FORCE_SSL_ADMIN') && FORCE_SSL_ADMIN,
      'wpConfigWorldReadable' => $world_readable,
    ];
  }

  private function audit_salts_configured() {
    $keys = [
      'AUTH_KEY', 'SECURE_AUTH_KEY', 'LOGGED_IN_KEY', 'NONCE_KEY',
      'AUTH_SALT', 'SECURE_AUTH_SALT', 'LOGGED_IN_SALT', 'NONCE_SALT',
    ];
    $seen = [];
    foreach ($keys as $key) {
      if (!defined($key)) {
        return false;
      }
      $value = (string) constant($key);
      if (strlen($value) < 32 || stripos($value, 'put your unique phrase here') !== false || isset($seen[$value])) {
        return false;
      }
      $seen[$value] = true;
    }
    return true;
  }

  private function audit_plugins() {
    if (!function_exists('get_plugins')) {
      require_once ABSPATH . 'wp-admin/includes/plugin.php';
    }
    $all = get_plugins();
    $active = (array) get_option('active_plugins', []);
    $updates = get_site_transient('update_plugins');
    $pending = (is_object($updates) && isset($updates->response) && is_array($updates->response))
      ? $updates->response
      : null;

    $items = [];
    $without_package = 0;
    foreach ($all as $file => $data) {
      $items[] = [
        'slug'            => strpos($file, '/') !== false ? strstr($file, '/', true) : basename($file, '.php'),
        'file'            => $file,
        'name'            => isset($data['Name']) ? wp_strip_all_tags((string) $data['Name']) : '',
        'version'         => isset($data['Version']) ? (string) $data['Version'] : '',
        'active'          => in_array($file, $active, true) || (is_multisite() && is_plugin_active_for_network($file)),
        'updateAvailable' => $pending === null ? null : isset($pending[$file]),
        'newVersion'      => ($pending !== null && isset($pending[$file]->new_version)) ? (string) $pending[$file]->new_version : null,
      ];
      if ($pending !== null && isset($pending[$file]) && empty($pending[$file]->package)) {
        $without_package++;
      }
    }

    $active_count = count(array_filter($items, function ($item) { return $item['active']; }));

    return [
      'total'            => count($items),
      'active'           => $active_count,
      'inactive'         => count($items) - $active_count,
      'updatesAvailable' => $pending === null ? null : count(array_intersect_key($pending, $all)),
      'mustUse'          => count(get_mu_plugins()),
      // 1.14: the connector never installs updates; they are made in WordPress (Dashboard > Updates).
      'updatesPossible'  => false,
      'updatesWithoutPackage' => $pending === null ? null : $without_package,
      'items'            => $items,
    ];
  }

  private function audit_themes() {
    $themes = wp_get_themes();
    $current = wp_get_theme();
    $updates = get_site_transient('update_themes');
    $pending = (is_object($updates) && isset($updates->response) && is_array($updates->response))
      ? $updates->response
      : null;

    $in_use = [$current->get_stylesheet() => true, $current->get_template() => true];

    $items = [];
    foreach ($themes as $slug => $theme) {
      $items[] = [
        'slug'     => (string) $slug,
        'name'     => wp_strip_all_tags((string) $theme->get('Name')),
        'version'  => (string) $theme->get('Version'),
        'inUse'    => isset($in_use[$slug]),
        'fallback' => (bool) preg_match('/^twenty/', (string) $slug),
      ];
    }

    return [
      'items'                 => $items,
      'total'                 => count($themes),
      'inactive'              => count(array_diff_key($themes, $in_use)),
      'childTheme'            => $current->get_stylesheet() !== $current->get_template(),
      'activeUpdateAvailable' => $pending === null
        ? null
        : (isset($pending[$current->get_stylesheet()]) || isset($pending[$current->get_template()])),
    ];
  }

  private function audit_performance() {
    global $wpdb;

    $opcache = null;
    if (function_exists('opcache_get_status')) {
      $status = @opcache_get_status(false);
      $opcache = is_array($status) && !empty($status['opcache_enabled']);
    } elseif (!extension_loaded('Zend OPcache')) {
      $opcache = false;
    }

    $page_cache = (defined('WP_CACHE') && WP_CACHE && file_exists(WP_CONTENT_DIR . '/advanced-cache.php'));

    return [
      'phpVersion'       => PHP_VERSION,
      'mysqlVersion'     => $wpdb->db_version(),
      'memoryLimitBytes' => wp_convert_hr_to_bytes((string) ini_get('memory_limit')),
      'maxExecutionTime' => (int) ini_get('max_execution_time'),
      'opcache'          => $opcache,
      'objectCache'      => (bool) wp_using_ext_object_cache(),
      'pageCache'        => $page_cache,
    ];
  }

  // phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- counts and cleanup on core tables need live results; there is no WordPress API for them.
  private function audit_database() {
    global $wpdb;

    $autoload = $wpdb->get_var(
      "SELECT SUM(LENGTH(option_value)) FROM {$wpdb->options} WHERE autoload IN ('yes','on','auto-on','auto')"
    );
    $expired = $this->count_expired_transients();
    $revisions = $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->posts} WHERE post_type = 'revision'");

    $size = null;
    $suppress = $wpdb->suppress_errors(true);
    $size_value = $wpdb->get_var($wpdb->prepare(
      'SELECT SUM(data_length + index_length) FROM information_schema.TABLES WHERE table_schema = %s',
      DB_NAME
    ));
    $wpdb->suppress_errors($suppress);
    if ($size_value !== null) {
      $size = (int) $size_value;
    }

    return [
      'autoloadBytes'     => $autoload === null ? null : (int) $autoload,
      'expiredTransients' => $expired,
      'revisions'         => $revisions === null ? null : (int) $revisions,
      'revisionsRemovable' => $this->count_excess_revisions(),
      'sizeBytes'         => $size,
    ];
  }
  // phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

  /** Mirrors Core_Upgrader::should_update_to_version() for minor releases. */
  private function audit_auto_updates() {
    $disabled = $this->auto_updater_disabled();

    $minor = get_site_option('auto_update_core_minor', 'enabled') === 'enabled';
    if (defined('WP_AUTO_UPDATE_CORE')) {
      $minor = WP_AUTO_UPDATE_CORE !== false;
    }
    $minor = (bool) apply_filters('allow_minor_auto_core_updates', $minor); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- reads the core setting.

    $installed = array_keys(get_plugins());
    $enabled = array_intersect($this->plugin_file_list(get_site_option('auto_update_plugins', [])), $installed);

    return [
      'updaterDisabled' => $disabled,
      'coreMinor'       => $disabled === true ? false : $minor,
      'pluginsAllowed'  => $disabled === true ? false : $this->plugin_auto_updates_allowed(),
      'pluginsEnabled'  => count($enabled),
      'pluginsTotal'    => count($installed),
    ];
  }

  private function audit_cron() {
    $events = 0;
    $overdue = 0;
    $cron = _get_cron_array();
    $threshold = time() - HOUR_IN_SECONDS;
    if (is_array($cron)) {
      foreach ($cron as $timestamp => $hooks) {
        $count = 0;
        foreach ((array) $hooks as $instances) {
          $count += is_array($instances) ? count($instances) : 0;
        }
        $events += $count;
        if ((int) $timestamp < $threshold) {
          $overdue += $count;
        }
      }
    }

    return [
      'disabled'  => defined('DISABLE_WP_CRON') && DISABLE_WP_CRON,
      'alternate' => defined('ALTERNATE_WP_CRON') && ALTERNATE_WP_CRON,
      'events'    => $events,
      'overdue'   => $overdue,
    ];
  }

  /**
   * Expensive file scans, each under a time budget and cached for 12 hours.
   * A scan that runs out of time reports null (unknown), never a partial count.
   */
  private function audit_red_flags($refresh) {
    $cached = $refresh ? false : get_transient('getsafe360_audit_scans');
    if (is_array($cached)) {
      return $cached;
    }

    $deadline = microtime(true) + self::AUDIT_SCAN_BUDGET_SECONDS;
    $result = [
      'uploadsPhpFiles'    => $this->audit_count_uploads_php($deadline),
      'coreModifiedFiles'  => $this->audit_core_modified_files($deadline),
      'unexpectedCoreFiles' => $this->audit_unexpected_core_files($deadline),
      'scannedAt'          => gmdate('c'),
    ];
    set_transient('getsafe360_audit_scans', $result, self::AUDIT_CACHE_TTL);
    return $result;
  }

  private function audit_count_uploads_php($deadline) {
    $uploads = wp_upload_dir(null, false);
    $base = isset($uploads['basedir']) ? $uploads['basedir'] : '';
    if (!$base || !is_dir($base)) {
      return 0;
    }

    $count = 0;
    try {
      $iterator = new \RecursiveIteratorIterator(
        new \RecursiveDirectoryIterator($base, \FilesystemIterator::SKIP_DOTS),
        \RecursiveIteratorIterator::LEAVES_ONLY
      );
      foreach ($iterator as $file) {
        if (microtime(true) > $deadline) {
          return null;
        }
        if (!preg_match('/\.(php[0-9]?|phtml|phar)$/i', $file->getFilename())) {
          continue;
        }
        // Plugins drop tiny "Silence is golden" index.php files into upload
        // folders to block directory listing; those are not a red flag.
        if (strtolower($file->getFilename()) === 'index.php' && $file->getSize() <= 128) {
          $silence = (string) @file_get_contents($file->getPathname());
          if (preg_match('#^<\?php\s*(//[^\r\n]*|/\*.*?\*/)?\s*$#s', $silence)) {
            continue;
          }
        }
        $count++;
      }
    } catch (\Exception $e) {
      return null;
    }
    return $count;
  }

  private function audit_core_modified_files($deadline) {
    $checksums = $this->fetch_core_checksums($deadline);
    if (!is_array($checksums) || empty($checksums)) {
      return null;
    }

    $modified = 0;
    foreach ($checksums as $file => $md5) {
      if (microtime(true) > $deadline) {
        return null;
      }
      // wp-content is user territory, and bundled themes/plugins may be updated or removed.
      if (strpos($file, 'wp-content/') === 0) {
        continue;
      }
      $path = ABSPATH . $file;
      if (!file_exists($path)) {
        continue;
      }
      if (md5_file($path) !== $md5) {
        $modified++;
      }
    }
    return $modified;
  }

  private function audit_environment() {
    $active = (array) get_option('active_plugins', []);
    if (is_multisite()) {
      // Network-activated plugins live in a site option, not in active_plugins.
      $active = array_merge($active, array_keys((array) get_site_option('active_sitewide_plugins', [])));
    }
    $has = function ($needle) use ($active) {
      foreach ($active as $file) {
        if (strpos($file, $needle) === 0) {
          return true;
        }
      }
      return false;
    };

    $multilingual = null;
    if ($has('sitepress-multilingual-cms/')) {
      $multilingual = 'wpml';
    } elseif ($has('polylang/') || $has('polylang-pro/')) {
      $multilingual = 'polylang';
    } elseif ($has('translatepress-multilingual/')) {
      $multilingual = 'translatepress';
    }

    return [
      'multisite'    => is_multisite(),
      'woocommerce'  => $has('woocommerce/'),
      'multilingual' => $multilingual,
      'locale'       => get_locale(),
    ];
  }

  // ---------- 1.13 social sharing tags and a single H1 per page ----------

  const SOCIAL_TAGS_OPTION = 'getsafe360_social_tags';
  /** The share card (1.15): the ID of the Media Library image the dashboard designed for this site. */
  /** Page schema (1.15): on/off. Article, WebPage, breadcrumbs and WooCommerce Product markup, built per page as it is rendered. */
  const PAGE_SCHEMA_OPTION = 'getsafe360_page_schema';
  /** Canonical tags (1.21): on/off. Pages whose head has no rel=canonical get one. */
  const CANONICAL_OPTION = 'getsafe360_canonical';
  /** XML sitemap (1.22): on/off. Keeps WordPress's own sitemap switched on and named in robots.txt. */
  const SITEMAP_OPTION = 'getsafe360_sitemap';
  /** Article signals (1.23): on/off. Posts and pages state their author and dates in the head when it does not. */
  const ARTICLE_SIGNALS_OPTION = 'getsafe360_article_signals';
  /** Main heading fallback (1.24): on/off. A page with no H1 gets one with its title, hidden from sight and read by search engines and screen readers. */
  const H1_FALLBACK_OPTION = 'getsafe360_h1_fallback';
  /** Structured data repair (1.25): on/off. JSON-LD blocks that are not valid JSON are repaired as the page is sent. */
  const SCHEMA_REPAIR_OPTION = 'getsafe360_schema_repair';
  /** Page language (1.27): on/off. A page whose <html> tag has no lang attribute gets the site's language. */
  const PAGE_LANGUAGE_OPTION = 'getsafe360_page_language';
  const META_FALLBACK_OPTION = 'getsafe360_meta_fallback';
  const TITLE_FALLBACK_OPTION = 'getsafe360_title_fallback';
  const VIEWPORT_OPTION = 'getsafe360_viewport';
  const HREFLANG_DEFAULT_OPTION = 'getsafe360_hreflang_default';
  const FAVICON_OPTION = 'getsafe360_favicon';
  /** Crawl traps (1.36): on/off. robots.txt keeps crawlers out of internal search results and reply links. */
  const CRAWL_TRAPS_OPTION = 'getsafe360_crawl_traps';
  /** IndexNow (1.37): on/off. Stores the key and a count; changed pages are announced to search engines that support IndexNow. */
  const INDEXNOW_OPTION = 'getsafe360_indexnow';
  const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
  const INDEXNOW_MAX_URLS = 100;
  private $indexnow_queue = [];
  const CRAWL_TRAP_RULES = ['Disallow: /?s=', 'Disallow: /*?s=', 'Disallow: /search/', 'Disallow: /*?replytocom='];
  const SHARE_IMAGE_OPTION = 'getsafe360_share_image';
  const SHARE_IMAGE_META = '_getsafe360_share_card';
  const SHARE_IMAGE_WIDTH = 1200;
  const SHARE_IMAGE_HEIGHT = 630;
  const SHARE_IMAGE_MAX_BYTES = 614400;
  const HEADING_FIX_OPTION = 'getsafe360_heading_fix';
  const PAGE_JSONLD_KEY = '_getsafe360_page_jsonld';
  const HEADING_CSS_MAX = 16000;

  /** Front-end HTML pages only: never admin, REST, AJAX, feeds or previews of other formats. */
  private function is_front_html_request() {
    if (is_admin() || wp_doing_ajax() || wp_is_json_request() || is_feed() || is_robots() || is_trackback()) return false;
    if (defined('REST_REQUEST') && REST_REQUEST) return false;
    return true;
  }

  /**
   * Whole-page changes (missing head tags, H1 fixes, page language, JSON-LD repair) go through the
   * template enhancement output buffer WordPress 6.9 added: WordPress owns the one buffer, calls this
   * filter once with the finished page and closes it. Before 6.9 there is no such buffer, and this
   * plugin does not open its own, so those features are not offered there.
   */
  private function output_enhancement_supported() {
    return function_exists('wp_start_template_enhancement_output_buffer');
  }

  /** Why a whole-page feature cannot be switched on here, as an action result; null when it can. */
  private function without_output_enhancement($action_id, $type) {
    if ($this->output_enhancement_supported()) return null;
    return $this->action_result($action_id, $type, 'failed', 'This needs WordPress 6.9 or newer, which can change a finished page safely. Update WordPress to use it. Nothing was changed.');
  }

  /** True while at least one whole-page feature is switched on. */
  private function enhancement_wanted() {
    $fix = $this->get_heading_fix();
    return (bool) (get_option(self::SOCIAL_TAGS_OPTION) || get_option(self::PAGE_SCHEMA_OPTION) || get_option(self::CANONICAL_OPTION)
      || get_option(self::ARTICLE_SIGNALS_OPTION) || get_option(self::H1_FALLBACK_OPTION) || get_option(self::SCHEMA_REPAIR_OPTION)
      || get_option(self::PAGE_LANGUAGE_OPTION) || get_option(self::META_FALLBACK_OPTION) || get_option(self::TITLE_FALLBACK_OPTION) || get_option(self::VIEWPORT_OPTION) || get_option(self::HREFLANG_DEFAULT_OPTION) || get_option(self::FAVICON_OPTION) || !empty($fix['enabled']));
  }

  /** Asks WordPress for its output buffer (only when a feature needs it, and only for front-end HTML pages). */
  public function maybe_enhance_output() {
    if (!$this->output_enhancement_supported() || !$this->is_front_html_request() || !$this->enhancement_wanted()) return;
    add_filter('wp_template_enhancement_output_buffer', [$this, 'enhance_output']);
  }

  /** The finished page, with whatever the switched-on features add or repair. A response that is not a whole page is returned as it is. */
  public function enhance_output($html) {
    if (!is_string($html) || stripos($html, '<html') === false) return $html;
    $html = $this->add_missing_head_tags($html);
    if (get_option(self::PAGE_LANGUAGE_OPTION)) $html = $this->add_page_language($html);
    if (get_option(self::SCHEMA_REPAIR_OPTION)) $html = $this->repair_schema_blocks($html);
    if (get_option(self::H1_FALLBACK_OPTION) && (is_singular() || is_front_page() || is_home())) $html = $this->add_missing_h1($html);
    $fix = $this->get_heading_fix();
    if (!empty($fix['enabled'])) $html = $this->demote_extra_h1($html);
    return $html;
  }

  /** The tags the head lacks, added just before </head>: WordPress, the theme and other plugins always win. */
  private function add_missing_head_tags($html) {
    if (!(get_option(self::SOCIAL_TAGS_OPTION) || get_option(self::PAGE_SCHEMA_OPTION) || get_option(self::CANONICAL_OPTION) || get_option(self::ARTICLE_SIGNALS_OPTION) || get_option(self::META_FALLBACK_OPTION) || get_option(self::TITLE_FALLBACK_OPTION) || get_option(self::VIEWPORT_OPTION) || get_option(self::HREFLANG_DEFAULT_OPTION) || get_option(self::FAVICON_OPTION))) return $html;
    $end = stripos($html, '</head>');
    if ($end === false) return $html;
    $head = substr($html, 0, $end);
    $add = '';
    if (get_option(self::FAVICON_OPTION) && !$this->head_has_icon($head)) {
      $icon = $this->logo_icon_tag();
      if ($icon !== '') $add .= "<!-- GetSafe 360 AI: site icon -->\n" . $icon;
    }
    if (get_option(self::HREFLANG_DEFAULT_OPTION)) {
      $default = $this->hreflang_default_tag($head);
      if ($default !== '') $add .= "<!-- GetSafe 360 AI: default language -->\n" . $default;
    }
    if (get_option(self::VIEWPORT_OPTION) && $this->head_meta($head, 'viewport') === null) {
      $add .= "<!-- GetSafe 360 AI: viewport -->\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n";
    }
    if (get_option(self::TITLE_FALLBACK_OPTION) && $this->seo_plugin() === null && !$this->head_has_title($head)) {
      $title = trim(wp_strip_all_tags((string) wp_get_document_title()));
      if ($title !== '') $add .= "<!-- GetSafe 360 AI: title -->\n" . sprintf("<title>%s</title>\n", esc_html($title));
    }
    if (get_option(self::META_FALLBACK_OPTION) && $this->seo_plugin() === null && $this->head_meta($head, 'description') === null) {
      $description = $this->fallback_description();
      if ($description !== null) $add .= "<!-- GetSafe 360 AI: description -->\n" . sprintf("<meta name=\"description\" content=\"%s\">\n", esc_attr($description));
    }
    $signals = get_option(self::ARTICLE_SIGNALS_OPTION) ? $this->missing_article_signals($head) : '';
    if ($signals) $add .= "<!-- GetSafe 360 AI: author and dates -->\n" . $signals;
    $canonical = get_option(self::CANONICAL_OPTION) ? $this->missing_canonical($head) : '';
    if ($canonical) $add .= "<!-- GetSafe 360 AI: canonical -->\n" . $canonical;
    $missing = get_option(self::SOCIAL_TAGS_OPTION) ? $this->missing_social_tags($head) : '';
    if ($missing) $add .= "<!-- GetSafe 360 AI: social sharing tags -->\n" . $missing;
    $schema = get_option(self::PAGE_SCHEMA_OPTION) ? $this->page_schema_script($head) : '';
    if ($schema) $add .= $schema;
    return $add === '' ? $html : substr($html, 0, $end) . $add . substr($html, $end);
  }

  /**
   * The x-default alternate for a head that links language versions without one: it points at the version in the
   * site's own language (Settings → General). Empty when the head has no alternates, has x-default, or no
   * alternate clearly matches the site language.
   */
  private function hreflang_default_tag($head) {
    $alternates = [];
    if (!preg_match_all('/<link\b[^>]*>/i', $head, $tags)) return '';
    foreach ($tags[0] as $tag) {
      if (!preg_match('/\brel\s*=\s*(["\'])[^"\']*\balternate\b[^"\']*\1/i', $tag)) continue;
      if (!preg_match('/\bhreflang\s*=\s*(["\'])(.*?)\1/i', $tag, $lang) || !preg_match('/\bhref\s*=\s*(["\'])(.*?)\1/i', $tag, $href)) continue;
      $code = strtolower(trim($lang[2]));
      if ($code === 'x-default') return '';
      if ($code !== '' && trim($href[2]) !== '') $alternates[$code] = html_entity_decode(trim($href[2]), ENT_QUOTES, 'UTF-8');
    }
    if (!$alternates) return '';
    $site = strtolower(str_replace('_', '-', (string) get_option('WPLANG') ?: 'en_US'));
    $base = explode('-', $site)[0];
    $url = null;
    if (isset($alternates[$site])) {
      $url = $alternates[$site];
    } elseif (isset($alternates[$base])) {
      $url = $alternates[$base];
    } else {
      $regional = array_filter($alternates, function ($href, $code) use ($base) { return strpos($code, $base . '-') === 0; }, ARRAY_FILTER_USE_BOTH);
      if (count($regional) === 1) $url = reset($regional);
    }
    return $url === null ? '' : sprintf("<link rel=\"alternate\" hreflang=\"x-default\" href=\"%s\">\n", esc_url($url));
  }

  /** True when the head already links an icon (favicon, shortcut icon or touch icon). */
  private function head_has_icon($head) {
    return (bool) preg_match('/<link\b[^>]*\brel\s*=\s*(["\'])[^"\']*\bicon\b[^"\']*\1/i', $head);
  }

  /** An icon link made from the site logo (Appearance → Customize), for sites without a site icon. Empty when there is no logo. */
  private function logo_icon_tag() {
    if (function_exists('has_site_icon') && has_site_icon()) return '';
    $logo = (int) get_theme_mod('custom_logo');
    if ($logo <= 0) return '';
    $url = wp_get_attachment_url($logo);
    if (!$url || !preg_match('#^https?://#i', $url)) return '';
    $mime = (string) get_post_mime_type($logo);
    $type = in_array($mime, ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/x-icon'], true) ? sprintf(' type="%s"', esc_attr($mime)) : '';
    return sprintf("<link rel=\"icon\" href=\"%s\"%s>\n", esc_url($url), $type);
  }

  /** True when the head already holds a <title> with text in it. */
  private function head_has_title($head) {
    return (bool) preg_match('~<title\b[^>]*>\s*[^<\s][^<]*</title>~i', $head);
  }

  /** Content of a <meta> in the head, by its property or name. */
  private function head_meta($head, $key) {
    $key = preg_quote($key, '/');
    if (preg_match('/<meta\b[^>]*(?:property|name)\s*=\s*["\']' . $key . '["\'][^>]*>/i', $head, $tag)
      && preg_match('/\bcontent\s*=\s*(["\'])(.*?)\1/is', $tag[0], $content)) {
      return html_entity_decode($content[2], ENT_QUOTES, 'UTF-8');
    }
    return null;
  }

  /** The image a share preview should show: the post's featured image, else the logo, else the site icon. */
  private function social_image() {
    if (is_singular() && has_post_thumbnail(get_queried_object_id())) {
      $url = get_the_post_thumbnail_url(get_queried_object_id(), 'large');
      if ($url) return $url;
    }
    if (is_singular()) {
      $own = $this->page_card_url(get_queried_object_id());
      if ($own) return $own;
    }
    $card = $this->share_image_url();
    if ($card) return $card;
    $logo = (int) get_theme_mod('custom_logo');
    if ($logo) {
      $url = wp_get_attachment_image_url($logo, 'full');
      if ($url) return $url;
    }
    $icon = get_site_icon_url(512);
    return $icon ? $icon : null;
  }

  /** The share card in the Media Library, or null when none was added or it was deleted. */
  private function share_image_url() {
    $id = (int) get_option(self::SHARE_IMAGE_OPTION);
    if (!$id || !get_post_meta($id, self::SHARE_IMAGE_META, true)) return null;
    $url = wp_get_attachment_url($id);
    return $url ? $url : null;
  }

  /** Removes the share card: the option and the Media Library image this plugin added. */
  private function remove_share_image() {
    $id = (int) get_option(self::SHARE_IMAGE_OPTION);
    delete_option(self::SHARE_IMAGE_OPTION);
    if ($id && get_post_meta($id, self::SHARE_IMAGE_META, true)) wp_delete_attachment($id, true);
  }

  /**
   * Adds the designed share card to the Media Library. The dashboard sends a
   * base64 PNG or JPEG; it is checked as an image of exactly 1200 x 630 pixels
   * and under 600 KB before anything is written. Returns the attachment ID or an error message.
   */
  private function store_share_image($image) {
    return $this->store_card_image($image, 'Share card', self::SHARE_IMAGE_META);
  }

  /** Stores a 1200 x 630 card in the Media Library, marked with `$meta` so only this plugin's cards are ever removed. */
  private function store_card_image($image, $title, $meta) {
    if (!is_array($image) || empty($image['data']) || !is_string($image['data'])) return 'The share image is missing.';
    if (strlen($image['data']) > (int) (self::SHARE_IMAGE_MAX_BYTES * 1.4)) return 'The share image is larger than 600 KB.';
    $bytes = base64_decode($image['data'], true);
    if ($bytes === false || $bytes === '' || strlen($bytes) > self::SHARE_IMAGE_MAX_BYTES) return 'The share image is not valid or is larger than 600 KB.';
    $info = @getimagesizefromstring($bytes); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- reports a non-image as false, handled below.
    $types = [IMAGETYPE_PNG => 'png', IMAGETYPE_JPEG => 'jpg'];
    if (!$info || !isset($types[$info[2]])) return 'The share image must be a PNG or JPEG.';
    if ((int) $info[0] !== self::SHARE_IMAGE_WIDTH || (int) $info[1] !== self::SHARE_IMAGE_HEIGHT) return 'The share image must be 1200 x 630 pixels.';

    require_once ABSPATH . 'wp-admin/includes/image.php';
    $upload = wp_upload_bits('getsafe360-share-card-' . wp_generate_password(6, false) . '.' . $types[$info[2]], null, $bytes);
    if (!empty($upload['error'])) return 'The image could not be saved: ' . $upload['error'];
    $attachment = wp_insert_attachment([
      'post_mime_type' => $info['mime'],
      'post_title'     => $title,
      'post_content'   => '',
      'post_status'    => 'inherit',
    ], $upload['file']);
    if (!$attachment || is_wp_error($attachment)) {
      wp_delete_file($upload['file']);
      return 'The image could not be added to the Media Library.';
    }
    wp_update_attachment_metadata($attachment, wp_generate_attachment_metadata($attachment, $upload['file']));
    update_post_meta($attachment, $meta, 1);
    return (int) $attachment;
  }

  /** The page's own address: the canonical WordPress or a plugin printed, else this page. */
  private function social_url($head) {
    if (preg_match('/<link\b[^>]*rel\s*=\s*["\']canonical["\'][^>]*href\s*=\s*["\']([^"\']+)/i', $head, $m)) return html_entity_decode($m[1], ENT_QUOTES, 'UTF-8');
    if (is_singular()) {
      $url = wp_get_canonical_url(get_queried_object_id());
      if ($url) return $url;
    }
    if (is_front_page()) return home_url('/');
    $path = isset($_SERVER['REQUEST_URI']) ? wp_parse_url(esc_url_raw(wp_unslash($_SERVER['REQUEST_URI'])), PHP_URL_PATH) : '/';
    return home_url($path ? $path : '/');
  }

  private function social_description($head) {
    $description = $this->head_meta($head, 'description');
    if (!$description && is_singular()) {
      $post = get_post(get_queried_object_id());
      if ($post) $description = $post->post_excerpt ? $post->post_excerpt : wp_trim_words(wp_strip_all_tags(str_replace('<', ' <', strip_shortcodes($post->post_content))), 30, '…');
    }
    if (!$description) $description = get_bloginfo('description');
    $description = trim(preg_replace('/\s+/', ' ', wp_strip_all_tags((string) $description)));
    return $description !== '' ? mb_substr($description, 0, 300) : null;
  }

  /** What the share image shows, in words (1.35): the featured image's alt text, else the page title. */
  private function social_image_alt($title) {
    if (is_singular() && has_post_thumbnail(get_queried_object_id())) {
      $alt = trim(wp_strip_all_tags((string) get_post_meta(get_post_thumbnail_id(get_queried_object_id()), '_wp_attachment_image_alt', true)));
      if ($alt !== '') return mb_substr($alt, 0, 200);
    }
    return $title !== '' ? mb_substr($title, 0, 200) : null;
  }

  /** The picture for an article's structured data (1.38): the featured image, else the page's own card, else the first picture in the text. */
  private function article_image($post) {
    $url = get_the_post_thumbnail_url($post->ID, 'large');
    if ($url) return $url;
    $card = $this->page_card_url($post->ID);
    if ($card) return $card;
    if (preg_match('/<img\b[^>]*\bsrc\s*=\s*(["\'])(.*?)\1/is', (string) $post->post_content, $m)) {
      $src = trim(html_entity_decode($m[2], ENT_QUOTES, 'UTF-8'));
      if (strpos($src, '//') === 0) $src = 'https:' . $src;
      elseif (isset($src[0]) && $src[0] === '/') $src = home_url($src);
      $parts = wp_parse_url($src);
      if (is_array($parts) && isset($parts['scheme'], $parts['host']) && in_array($parts['scheme'], ['http', 'https'], true) && strpos($src, 'data:') !== 0) return esc_url_raw($src);
    }
    return null;
  }

  /** The post's first category, unless it is the catch-all default one. */
  private function article_section($post) {
    $cats = get_the_category($post->ID);
    if (!$cats || $cats[0]->term_id === (int) get_option('default_category')) return null;
    return wp_strip_all_tags($cats[0]->name);
  }

  /** Words in the post's own text (shortcodes and tags left out). */
  private function article_word_count($post) {
    $text = wp_strip_all_tags(strip_shortcodes((string) $post->post_content));
    return (int) preg_match_all('/[\p{L}\p{N}][\p{L}\p{N}\'’-]*/u', $text);
  }

  /** The Open Graph and Twitter tags this page lacks, each from this page's own data. */
  private function missing_social_tags($head) {
    $tags = [];
    $add = function ($attr, $key, $value, $is_url = false) use (&$tags, $head) {
      if ($value === null || $value === '' || $this->head_meta($head, $key) !== null) return;
      $tags[] = sprintf('<meta %s="%s" content="%s">', $attr, esc_attr($key), $is_url ? esc_url($value) : esc_attr($value));
    };
    $title = trim(wp_strip_all_tags(html_entity_decode(wp_get_document_title(), ENT_QUOTES, 'UTF-8')));
    $image = $this->social_image();
    $add('property', 'og:title', $title);
    $add('property', 'og:description', $this->social_description($head));
    $add('property', 'og:url', $this->social_url($head), true);
    $add('property', 'og:type', is_singular('post') ? 'article' : 'website');
    $add('property', 'og:site_name', get_bloginfo('name'));
    $add('property', 'og:locale', get_locale());
    $add('property', 'og:image', $image, true);
    if ($image && ($image === $this->share_image_url() || (is_singular() && $image === $this->page_card_url(get_queried_object_id())))) {
      $add('property', 'og:image:width', (string) self::SHARE_IMAGE_WIDTH);
      $add('property', 'og:image:height', (string) self::SHARE_IMAGE_HEIGHT);
    } elseif ($image && is_singular() && has_post_thumbnail(get_queried_object_id())) {
      // A featured image: its real size and type let networks draw the preview on the first share (1.39).
      $thumb = get_post_thumbnail_id(get_queried_object_id());
      $src = wp_get_attachment_image_src($thumb, 'large');
      if (is_array($src) && $src[0] === $image && (int) $src[1] > 0 && (int) $src[2] > 0) {
        $add('property', 'og:image:width', (string) (int) $src[1]);
        $add('property', 'og:image:height', (string) (int) $src[2]);
        $mime = get_post_mime_type($thumb);
        if (is_string($mime) && strpos($mime, 'image/') === 0) $add('property', 'og:image:type', $mime);
      }
    }
    if ($image) {
      $alt = $this->social_image_alt($title);
      $add('property', 'og:image:alt', $alt);
      $add('name', 'twitter:image:alt', $alt);
    }
    $add('name', 'twitter:card', $image ? 'summary_large_image' : 'summary');
    if (is_singular('post')) {
      $post = get_post(get_queried_object_id());
      if ($post && $post->post_status === 'publish' && !$post->post_password) {
        $cats = get_the_category($post->ID);
        if ($cats && $cats[0]->term_id !== (int) get_option('default_category')) $add('property', 'article:section', wp_strip_all_tags($cats[0]->name));
        if ($this->head_meta($head, 'article:tag') === null) {
          $names = wp_get_post_tags($post->ID, ['fields' => 'names']);
          if (is_array($names)) foreach (array_slice($names, 0, 5) as $name) $tags[] = '<meta property="article:tag" content="' . esc_attr(wp_strip_all_tags($name)) . '">';
        }
      }
    }
    return $tags ? implode("\n", $tags) . "\n" : '';
  }

  /** The address search engines should treat as this page's own, or null for pages that should not have one. */
  private function canonical_address() {
    if (is_404() || is_search() || is_feed() || is_embed()) return null;
    if (is_singular()) return wp_get_canonical_url(get_queried_object_id()) ?: null;
    if (is_front_page() && !is_paged()) return home_url('/');
    $link = null;
    if (is_home()) {
      $page = (int) get_option('page_for_posts');
      $link = $page ? get_permalink($page) : home_url('/');
    } elseif (is_category() || is_tag() || is_tax()) {
      $term = get_queried_object();
      $link = $term && !empty($term->term_id) ? get_term_link($term) : null;
    } elseif (is_post_type_archive()) {
      $link = get_post_type_archive_link(get_query_var('post_type') ? (is_array(get_query_var('post_type')) ? reset(get_query_var('post_type')) : get_query_var('post_type')) : 'post');
    } elseif (is_author()) {
      $link = get_author_posts_url((int) get_queried_object_id());
    } elseif (is_date()) {
      $y = (int) get_query_var('year'); $m = (int) get_query_var('monthnum'); $d = (int) get_query_var('day');
      $link = $d ? get_day_link($y, $m, $d) : ($m ? get_month_link($y, $m) : get_year_link($y));
    }
    if (!$link || is_wp_error($link)) return null;
    // Page 2 and later of a list are their own pages.
    return is_paged() ? get_pagenum_link((int) get_query_var('paged')) : $link;
  }

  /** The canonical link tag when the head has none, else an empty string. Tags of WordPress, the theme or an SEO plugin always win. */
  private function missing_canonical($head) {
    if (preg_match('/<link\b[^>]*rel\s*=\s*["\']canonical["\']/i', $head)) return '';
    $url = $this->canonical_address();
    return $url ? '<link rel="canonical" href="' . esc_url($url) . "\" />\n" : '';
  }

  /** The author's public name for a post, or null when only a login name or an address is available (those are never published). */
  private function public_author_name($post) {
    return $this->public_user_name(get_userdata((int) $post->post_author));
  }

  /** The same rule for a user: a public name, never a login name or an address. */
  private function public_user_name($user) {
    if (!($user instanceof WP_User)) return null;
    $name = trim(wp_strip_all_tags((string) $user->display_name));
    if ($name === '' || strcasecmp($name, (string) $user->user_login) === 0 || strcasecmp($name, (string) $user->user_nicename) === 0 || strpos($name, '@') !== false) return null;
    return $name;
  }

  /** The author and date tags a post or page lacks. Tags WordPress, the theme or another plugin printed stay. */
  private function missing_article_signals($head) {
    if (!is_singular(['post', 'page'])) return '';
    $post = get_post(get_queried_object_id());
    if (!$post || $post->post_status !== 'publish' || $post->post_password) return '';
    $tags = [];
    if ($post->post_type === 'post' && $this->head_meta($head, 'author') === null) {
      $author = $this->public_author_name($post);
      if ($author) $tags[] = '<meta name="author" content="' . esc_attr($author) . '">';
    }
    if ($this->head_meta($head, 'article:published_time') === null) $tags[] = '<meta property="article:published_time" content="' . esc_attr(get_the_date('c', $post)) . '">';
    if ($this->head_meta($head, 'article:modified_time') === null) $tags[] = '<meta property="article:modified_time" content="' . esc_attr(get_the_modified_date('c', $post)) . '">';
    return $tags ? implode("\n", $tags) . "\n" : '';
  }

  private function apply_article_signals_action($action_id, $payload) {
    $type = 'set_article_signals';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::ARTICLE_SIGNALS_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether author and date tags should be on. Nothing was changed.', ['articleSignals' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled && $this->seo_plugin()) {
      return $this->action_result($action_id, $type, 'failed', 'An SEO plugin writes the author and date tags on this site. Nothing was changed.', ['articleSignals' => $previous]);
    }
    if ($enabled) {
      update_option(self::ARTICLE_SIGNALS_OPTION, 1, true);
    } else {
      delete_option(self::ARTICLE_SIGNALS_OPTION);
    }
    $message = $enabled
      ? 'Posts now state their author (by public name only) and pages and posts state when they were published and last changed, wherever those tags were missing.'
      : 'Author and date tags from the connector are off.';
    return $this->action_result($action_id, $type, 'applied', $message, ['articleSignals' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  private function apply_canonical_action($action_id, $payload) {
    $type = 'set_canonical';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::CANONICAL_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether canonical tags should be on. Nothing was changed.', ['canonical' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled) {
      update_option(self::CANONICAL_OPTION, 1, true);
    } else {
      delete_option(self::CANONICAL_OPTION);
    }
    $message = $enabled
      ? 'Every page that had no canonical tag now carries one. Tags already there are kept.'
      : 'Canonical tags from the connector are off.';
    return $this->action_result($action_id, $type, 'applied', $message, ['canonical' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  private function apply_social_tags_action($action_id, $payload) {
    $type = 'set_social_tags';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::SOCIAL_TAGS_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether social sharing tags should be on. Nothing was changed.', ['socialTags' => $previous]);
    }
    $enabled = $payload['enabled'];
    // 1.15: `shareImage` adds the designed card; null removes it; absent leaves it as it is.
    $touch_image = array_key_exists('shareImage', $payload);
    $has_card = $this->share_image_url() !== null;
    if ($touch_image && $payload['shareImage'] !== null) {
      $stored = $this->store_share_image($payload['shareImage']);
      if (is_string($stored)) {
        return $this->action_result($action_id, $type, 'failed', $stored . ' Nothing was changed.', ['socialTags' => $previous, 'shareImage' => $has_card]);
      }
      $this->remove_share_image(); // replaces an earlier card of this plugin
      update_option(self::SHARE_IMAGE_OPTION, $stored, false);
    } elseif ($touch_image) {
      $this->remove_share_image();
    }
    if ($enabled) {
      update_option(self::SOCIAL_TAGS_OPTION, 1, true);
    } else {
      delete_option(self::SOCIAL_TAGS_OPTION);
    }
    $message = $enabled
      ? ($this->social_image() ? 'Every page now carries the social sharing tags it was missing, from its own title, description and image.' : 'Every page now carries the social sharing tags it was missing. Add a site logo or icon (or featured images) so shares show a picture.')
      : 'Social sharing tags from the connector are off.';
    $inverse = ['enabled' => $previous];
    // Undoing a fix that added the card removes the card; a card that was already there is not touched.
    if ($touch_image && $payload['shareImage'] !== null) $inverse['shareImage'] = null;
    return $this->action_result($action_id, $type, 'applied', $message, ['socialTags' => $enabled, 'socialImage' => (bool) $this->social_image(), 'shareImage' => $this->share_image_url() !== null],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => $inverse]);
  }


  // ---------- 1.15 page schema: Article, WebPage, breadcrumbs and Product, from WordPress's own data ----------

  /** Every schema.org @type the head already declares in JSON-LD, so nothing is added twice. */
  private function head_schema_types($head) {
    $types = [];
    if (!preg_match_all('/<script\b[^>]*type\s*=\s*["\']application\/ld\+json["\'][^>]*>(.*?)<\/script>/is', $head, $blocks)) return $types;
    $walk = function ($value) use (&$walk, &$types) {
      if (!is_array($value)) return;
      if (isset($value['@type'])) foreach ((array) $value['@type'] as $type) if (is_string($type)) $types[$type] = true;
      foreach ($value as $child) $walk($child);
    };
    foreach ($blocks[1] as $json) $walk(json_decode(html_entity_decode($json, ENT_QUOTES, 'UTF-8'), true));
    return array_keys($types);
  }

  /** Home, then the page's ancestors (or a post's first category), then the page itself. */
  private function page_breadcrumb_nodes($id) {
    $trail = [['name' => get_bloginfo('name'), 'url' => home_url('/')]];
    $ancestors = array_reverse(get_post_ancestors($id));
    if (!$ancestors && get_post_type($id) === 'post') {
      $cats = get_the_category($id);
      if ($cats) {
        $chain = array_reverse(get_ancestors($cats[0]->term_id, 'category'));
        foreach (array_merge($chain, [$cats[0]->term_id]) as $term_id) {
          $term = get_term($term_id, 'category');
          $link = $term && !is_wp_error($term) ? get_term_link($term) : null;
          if ($link && !is_wp_error($link)) $trail[] = ['name' => $term->name, 'url' => $link];
        }
      }
    }
    foreach ($ancestors as $ancestor) $trail[] = ['name' => get_the_title($ancestor), 'url' => get_permalink($ancestor)];
    $trail[] = ['name' => get_the_title($id), 'url' => get_permalink($id)];
    if (count($trail) < 2) return null;
    $items = [];
    foreach ($trail as $i => $crumb) {
      if ($crumb['name'] === '' || !$crumb['url']) continue;
      $items[] = ['@type' => 'ListItem', 'position' => count($items) + 1, 'name' => wp_strip_all_tags($crumb['name']), 'item' => $crumb['url']];
    }
    return count($items) >= 2 ? ['@type' => 'BreadcrumbList', '@id' => get_permalink($id) . '#breadcrumb', 'itemListElement' => $items] : null;
  }

  private function schema_logo_url() {
    $logo_id = (int) get_theme_mod('custom_logo');
    $logo = $logo_id ? wp_get_attachment_image_url($logo_id, 'full') : get_site_icon_url(512);
    return $logo ? $logo : null;
  }

  /** A WooCommerce product as schema.org Product (price, currency, stock and rating when it has reviews). */
  private function product_schema_node($id) {
    if (!function_exists('wc_get_product')) return null;
    $product = wc_get_product($id);
    if (!$product) return null;
    $url = get_permalink($id);
    $node = ['@type' => 'Product', '@id' => $url . '#product', 'name' => wp_strip_all_tags($product->get_name()), 'url' => $url];
    $description = trim(wp_strip_all_tags($product->get_short_description() ? $product->get_short_description() : $product->get_description()));
    if ($description !== '') $node['description'] = mb_substr($description, 0, 500);
    if ($product->get_sku()) $node['sku'] = $product->get_sku();
    $image = get_the_post_thumbnail_url($id, 'large');
    if ($image) $node['image'] = [$image];
    $price = $product->get_price();
    if ($price !== '' && $price !== null) {
      $availability = $product->is_in_stock() ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock';
      $currency = function_exists('get_woocommerce_currency') ? get_woocommerce_currency() : null;
      if ($product->is_type('variable')) {
        $offer = ['@type' => 'AggregateOffer', 'lowPrice' => (string) $product->get_variation_price('min'), 'highPrice' => (string) $product->get_variation_price('max'), 'offerCount' => count($product->get_children())];
      } else {
        $offer = ['@type' => 'Offer', 'price' => (string) $price, 'url' => $url];
      }
      if ($currency) $offer['priceCurrency'] = $currency;
      $offer['availability'] = $availability;
      $node['offers'] = $offer;
    }
    if ($product->get_review_count() > 0 && (float) $product->get_average_rating() > 0) {
      $node['aggregateRating'] = ['@type' => 'AggregateRating', 'ratingValue' => (string) $product->get_average_rating(), 'reviewCount' => (int) $product->get_review_count()];
    }
    return $node;
  }

  /**
   * The JSON-LD this page lacks, as one <script> (or ''): breadcrumbs, an article
   * for posts, a WebPage for pages, a Product for WooCommerce products. Built from
   * the page's own data when it is rendered, so it covers every page at once. Types
   * the head already declares are left alone, and nothing is added while an SEO
   * plugin writes the schema.
   */
  /**
   * YouTube videos in the page's own content (1.33): the block editor's embeds, plain video links, [embed]
   * and iframes. Returns the 11-character ids, at most three, in the order they appear.
   */
  private function youtube_ids($content) {
    $pattern = '~(?:youtube(?:-nocookie)?\.com/(?:watch\?(?:[^"\'\s<>]*?[&;])?v=|embed/|shorts/|live/)|youtu\.be/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])~i';
    if (!preg_match_all($pattern, (string) $content, $m)) return [];
    return array_slice(array_values(array_unique($m[1])), 0, 3);
  }

  /** VideoObject nodes for the YouTube videos on this page. No request is made: the thumbnail address follows from the id. */
  private function video_nodes($post, $url, $title) {
    $ids = $this->youtube_ids($post->post_content);
    if (!$ids) return [];
    $description = $this->schema_description($post);
    $nodes = [];
    foreach ($ids as $i => $id) {
      $nodes[] = [
        '@type'        => 'VideoObject',
        '@id'          => $url . '#video-' . ($i + 1),
        // One video: the page's own title and description. Several: told apart by their position on the page.
        'name'         => count($ids) > 1 ? mb_substr($title, 0, 90) . ' (' . ($i + 1) . '/' . count($ids) . ')' : mb_substr($title, 0, 110),
        'description'  => $description ? $description : mb_substr($title, 0, 110),
        'thumbnailUrl' => ['https://i.ytimg.com/vi/' . $id . '/hqdefault.jpg'],
        'uploadDate'   => get_the_date('c', $post->ID),
        'embedUrl'     => 'https://www.youtube.com/embed/' . $id,
      ];
    }
    return $nodes;
  }

  private function page_schema_script($head) {
    if ($this->seo_plugin() !== null) return '';
    if (!is_singular()) return $this->archive_schema_script($head);
    if (is_front_page()) return '';
    $id = get_queried_object_id();
    $post = $id ? get_post($id) : null;
    if (!$post || post_password_required($post)) return '';

    $have = $this->head_schema_types($head);
    $has = function (array $names) use ($have) { return (bool) array_intersect($names, $have); };
    $home = home_url('/');
    $url = get_permalink($id);
    $title = wp_strip_all_tags(get_the_title($id));
    $nodes = [];

    if (!$has(['BreadcrumbList'])) {
      $crumbs = $this->page_breadcrumb_nodes($id);
      if ($crumbs) $nodes[] = $crumbs;
    }

    if ($post->post_type === 'product' && !$has(['Product'])) {
      $product = $this->product_schema_node($id);
      if ($product) $nodes[] = $product;
    } elseif ($post->post_type === 'post' && !$has(['Article', 'BlogPosting', 'NewsArticle', 'TechArticle'])) {
      $article = ['@type' => 'BlogPosting', '@id' => $url . '#article', 'headline' => mb_substr($title, 0, 110), 'url' => $url,
        'datePublished' => get_the_date('c', $id), 'dateModified' => get_the_modified_date('c', $id),
        'mainEntityOfPage' => ['@type' => 'WebPage', '@id' => $url], 'inLanguage' => get_bloginfo('language')];
      $author = get_the_author_meta('display_name', $post->post_author);
      if ($author) $article['author'] = ['@type' => 'Person', 'name' => $author, 'url' => get_author_posts_url($post->post_author)];
      $image = $this->article_image($post);
      if ($image) $article['image'] = [$image];
      $section = $this->article_section($post);
      if ($section) $article['articleSection'] = $section;
      $keywords = wp_get_post_tags($id, ['fields' => 'names']);
      if (is_array($keywords) && $keywords) $article['keywords'] = implode(', ', array_map('wp_strip_all_tags', array_slice($keywords, 0, 10)));
      $words = $this->article_word_count($post);
      if ($words > 0) $article['wordCount'] = $words;
      $description = $this->schema_description($post);
      if ($description) $article['description'] = $description;
      $publisher = ['@type' => 'Organization', 'name' => wp_strip_all_tags(get_bloginfo('name'))];
      $logo = $this->schema_logo_url();
      if ($logo) $publisher['logo'] = ['@type' => 'ImageObject', 'url' => $logo];
      $article['publisher'] = $publisher;
      $nodes[] = $article;
    } elseif ($post->post_type === 'page' && !$has(['WebPage', 'AboutPage', 'ContactPage', 'CollectionPage', 'FAQPage', 'ProfilePage'])) {
      $page = ['@type' => 'WebPage', '@id' => $url . '#webpage', 'url' => $url, 'name' => $title,
        'datePublished' => get_the_date('c', $id), 'dateModified' => get_the_modified_date('c', $id),
        'isPartOf' => ['@type' => 'WebSite', '@id' => $home . '#website', 'name' => wp_strip_all_tags(get_bloginfo('name')), 'url' => $home],
        'inLanguage' => get_bloginfo('language')];
      $description = $this->schema_description($post);
      if ($description) $page['description'] = $description;
      $nodes[] = $page;
    }

    if (!$has(['VideoObject'])) {
      foreach ($this->video_nodes($post, $url, $title) as $video) $nodes[] = $video;
    }

    if (!$nodes) return '';
    $json = wp_json_encode(['@context' => 'https://schema.org', '@graph' => $nodes], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    return $json ? "<!-- GetSafe 360 AI: page schema -->\n<script type=\"application/ld+json\">" . $json . "</script>\n" : '';
  }

  /** Breadcrumbs for a list page: the site, then the given trail, the last item being this page. */
  private function trail_breadcrumb($trail, $url) {
    array_unshift($trail, ['name' => get_bloginfo('name'), 'url' => home_url('/')]);
    $items = [];
    foreach ($trail as $crumb) {
      if ($crumb['name'] === '' || !$crumb['url']) continue;
      $items[] = ['@type' => 'ListItem', 'position' => count($items) + 1, 'name' => wp_strip_all_tags($crumb['name']), 'item' => $crumb['url']];
    }
    return count($items) >= 2 ? ['@type' => 'BreadcrumbList', '@id' => $url . '#breadcrumb', 'itemListElement' => $items] : null;
  }

  /**
   * Structured data for list pages (1.40): a category, tag or other term page, an author page and the blog
   * page get breadcrumbs and a CollectionPage (a ProfilePage for authors). Only the first page of a list,
   * never a page search engines are asked to skip, and never a login name. Types the head declares stay.
   */
  private function archive_schema_script($head) {
    if (is_paged() || is_404() || is_search() || is_feed() || is_embed() || is_front_page() || is_date() || is_post_type_archive()) return '';
    $robots = apply_filters('wp_robots', ['max-image-preview' => 'large']);
    if (is_array($robots) && !empty($robots['noindex'])) return '';
    $have = $this->head_schema_types($head);
    $has = function (array $names) use ($have) { return (bool) array_intersect($names, $have); };
    $home = home_url('/');
    $site = ['@type' => 'WebSite', '@id' => $home . '#website', 'name' => wp_strip_all_tags(get_bloginfo('name')), 'url' => $home];
    $object = get_queried_object();
    $trail = [];
    $page = null;

    if ($object instanceof WP_Term && is_taxonomy_viewable($object->taxonomy)) {
      $url = get_term_link($object);
      if (is_wp_error($url) || !$url) return '';
      if (is_taxonomy_hierarchical($object->taxonomy)) {
        foreach (array_reverse(get_ancestors($object->term_id, $object->taxonomy)) as $parent_id) {
          $parent = get_term($parent_id, $object->taxonomy);
          $link = $parent && !is_wp_error($parent) ? get_term_link($parent) : null;
          if ($link && !is_wp_error($link)) $trail[] = ['name' => $parent->name, 'url' => $link];
        }
      }
      $trail[] = ['name' => $object->name, 'url' => $url];
      $page = ['@type' => 'CollectionPage', '@id' => $url . '#webpage', 'url' => $url, 'name' => wp_strip_all_tags($object->name), 'isPartOf' => $site, 'inLanguage' => get_bloginfo('language')];
      $about = trim(preg_replace('/\s+/', ' ', wp_strip_all_tags((string) $object->description)));
      if ($about !== '') $page['description'] = mb_substr($about, 0, 300);
    } elseif ($object instanceof WP_User) {
      $name = $this->public_user_name($object);
      if ($name === null || !count_user_posts($object->ID, 'post', true)) return '';
      $url = get_author_posts_url($object->ID);
      $trail[] = ['name' => $name, 'url' => $url];
      $person = ['@type' => 'Person', 'name' => $name, 'url' => $url];
      $bio = trim(preg_replace('/\s+/', ' ', wp_strip_all_tags((string) get_the_author_meta('description', $object->ID))));
      if ($bio !== '') $person['description'] = mb_substr($bio, 0, 300);
      $page = ['@type' => 'ProfilePage', '@id' => $url . '#webpage', 'url' => $url, 'name' => $name, 'isPartOf' => $site, 'mainEntity' => $person, 'inLanguage' => get_bloginfo('language')];
    } elseif (is_home()) {
      $posts_page = (int) get_option('page_for_posts');
      $url = $posts_page ? get_permalink($posts_page) : null;
      if (!$url) return '';
      $title = wp_strip_all_tags(get_the_title($posts_page));
      $trail[] = ['name' => $title, 'url' => $url];
      $page = ['@type' => 'CollectionPage', '@id' => $url . '#webpage', 'url' => $url, 'name' => $title, 'isPartOf' => $site, 'inLanguage' => get_bloginfo('language')];
    } else {
      return '';
    }

    $nodes = [];
    if (!$has(['BreadcrumbList'])) {
      $crumbs = $this->trail_breadcrumb($trail, $page['url']);
      if ($crumbs) $nodes[] = $crumbs;
    }
    if (!$has(['CollectionPage', 'ProfilePage', 'WebPage'])) $nodes[] = $page;
    if (!$nodes) return '';
    $json = wp_json_encode(['@context' => 'https://schema.org', '@graph' => $nodes], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    return $json ? "<!-- GetSafe 360 AI: page schema -->\n<script type=\"application/ld+json\">" . $json . "</script>\n" : '';
  }

  private function schema_description($post) {
    $text = $post->post_excerpt ? $post->post_excerpt : wp_trim_words(wp_strip_all_tags(str_replace('<', ' <', strip_shortcodes($post->post_content))), 30, '…');
    $text = trim(preg_replace('/\s+/', ' ', (string) $text));
    return $text !== '' ? mb_substr($text, 0, 300) : null;
  }

  private function apply_page_schema_action($action_id, $payload) {
    $type = 'set_page_schema';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::PAGE_SCHEMA_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether page schema should be on. Nothing was changed.', ['pageSchema' => $previous]);
    }
    $plugin = $this->seo_plugin();
    if ($payload['enabled'] && $plugin !== null) {
      return $this->action_result($action_id, $type, 'skipped', sprintf('%s already writes page schema; adding it here would duplicate it. Nothing was changed.', $plugin), ['pageSchema' => $previous]);
    }
    if ($payload['enabled']) {
      update_option(self::PAGE_SCHEMA_OPTION, 1, true);
    } else {
      delete_option(self::PAGE_SCHEMA_OPTION);
    }
    $message = $payload['enabled']
      ? 'Every post, page and product now carries its own schema.org markup (breadcrumbs, article or page details, and product price and stock), unless it already has it.'
      : 'Page schema from the connector is off.';
    return $this->action_result($action_id, $type, 'applied', $message, ['pageSchema' => $payload['enabled']],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /** Types a reviewed per-page block may declare (1.16): FAQ pages and a short list of local business types. */
  const PAGE_JSONLD_KEYS = ['FAQPage', 'LocalBusiness'];
  const LOCAL_BUSINESS_TYPES = ['LocalBusiness', 'Restaurant', 'Dentist', 'Store', 'LegalService', 'ProfessionalService', 'HealthAndBeautyBusiness',
    'HomeAndConstructionBusiness', 'AutomotiveBusiness', 'FinancialService', 'MedicalBusiness', 'Physician', 'Attorney', 'Plumber', 'Electrician',
    'HairSalon', 'BeautySalon', 'Bakery', 'CafeOrCoffeeShop', 'Hotel', 'RealEstateAgent', 'TravelAgency'];

  /**
   * One value of a reviewed block, cleaned: strings lose tags and control characters, nested data
   * is limited in depth and size, keys must be plain schema.org property names. Returns null when
   * the value is not usable.
   */
  private function clean_jsonld_value($value, $depth, &$count) {
    if (++$count > 200 || $depth > 5) return null;
    if (is_bool($value) || is_int($value) || is_float($value)) return $value;
    if (is_string($value)) {
      $text = trim(wp_strip_all_tags($value));
      $text = trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', '', $text));
      return $text === '' ? null : mb_substr($text, 0, 1000);
    }
    if (!is_array($value)) return null;
    $out = [];
    $is_list = array_keys($value) === range(0, count($value) - 1);
    foreach ($value as $key => $child) {
      if (!$is_list && (!is_string($key) || !preg_match('/^@?[A-Za-z]{1,40}$/', $key))) return null;
      $clean = $this->clean_jsonld_value($child, $depth + 1, $count);
      if ($clean === null) return null;
      if ($is_list) $out[] = $clean; else $out[$key] = $clean;
    }
    return $out ? $out : null;
  }

  /** A block ready to store, or an error message. FAQPage needs questions with answers; a business needs a name and an address. */
  private function clean_page_jsonld($key, $node, $restoring) {
    if (!is_array($node)) return 'The structured data must be an object.';
    $count = 0;
    $clean = $this->clean_jsonld_value($node, 0, $count);
    if (!is_array($clean)) return 'The structured data has a value the connector does not accept.';
    $clean['@context'] = 'https://schema.org';
    $type = isset($clean['@type']) && is_string($clean['@type']) ? $clean['@type'] : '';
    if ($key === 'FAQPage') {
      if ($type !== 'FAQPage') return 'This block must be a FAQPage.';
      $items = isset($clean['mainEntity']) && is_array($clean['mainEntity']) ? $clean['mainEntity'] : [];
      if (count($items) < 1 || count($items) > 10) return 'A FAQPage needs 1 to 10 questions.';
      foreach ($items as $item) {
        if (!is_array($item) || ($item['@type'] ?? '') !== 'Question' || empty($item['name'])
          || ($item['acceptedAnswer']['@type'] ?? '') !== 'Answer' || empty($item['acceptedAnswer']['text'])) {
          return 'Each FAQ entry needs a question and an answer.';
        }
      }
    } else {
      if (!in_array($type, self::LOCAL_BUSINESS_TYPES, true)) return 'This block must be a local business type.';
      if (empty($clean['name']) || empty($clean['address']) || !is_array($clean['address'])) return 'A business needs a name and an address.';
    }
    return $clean;
  }

  /**
   * Alt text of one image in the Media library. The image is named by its address on this site
   * and must be a real image attachment. Text that is already there is never overwritten (an
   * undo is the only way to change it back); undo returns the previous text, or removes it.
   */
  private function apply_image_alt_action($action_id, $payload) {
    $type = 'set_image_alt';
    $restoring = !empty($payload['restore']);
    $attachment_id = 0;
    if ($restoring) {
      $attachment_id = isset($payload['attachmentId']) ? absint($payload['attachmentId']) : 0;
    } else {
      $url = isset($payload['url']) && is_string($payload['url']) ? esc_url_raw($payload['url']) : '';
      $home_host = wp_parse_url(home_url(), PHP_URL_HOST);
      $url_host = $url !== '' ? wp_parse_url($url, PHP_URL_HOST) : null;
      if ($url === '' || !$url_host || strcasecmp((string) $url_host, (string) $home_host) !== 0) {
        return $this->action_result($action_id, $type, 'failed', 'The image address is not on this site. Nothing was changed.');
      }
      $attachment_id = (int) attachment_url_to_postid($url);
      if (!$attachment_id) {
        // A resized copy a theme no longer lists (name-300x200.jpg): look the original up.
        $original = preg_replace('/-\d+x\d+(\.[A-Za-z0-9]+)(\?.*)?$/', '$1', $url);
        if ($original !== $url) $attachment_id = (int) attachment_url_to_postid($original);
      }
    }
    if (!$attachment_id || get_post_type($attachment_id) !== 'attachment' || !wp_attachment_is_image($attachment_id)) {
      return $this->action_result($action_id, $type, 'failed', 'No image in the Media library matches this address. Nothing was changed.');
    }

    $old = get_post_meta($attachment_id, '_wp_attachment_image_alt', true);
    $old = is_string($old) ? $old : '';
    $alt = array_key_exists('alt', $payload) ? $payload['alt'] : null;
    if ($alt !== null && !is_string($alt)) {
      return $this->action_result($action_id, $type, 'failed', 'The description must be text. Nothing was changed.');
    }
    if ($alt !== null) {
      $alt = sanitize_text_field($alt);
      $max = $restoring ? 2000 : 200;
      if (mb_strlen($alt) > $max || (!$restoring && $alt === '')) {
        return $this->action_result($action_id, $type, 'failed', sprintf('The description must be 1 to %d characters. Nothing was changed.', $max));
      }
    } elseif (!$restoring) {
      return $this->action_result($action_id, $type, 'failed', 'No description given. Nothing was changed.');
    }
    if (!$restoring && trim($old) !== '') {
      return $this->action_result($action_id, $type, 'skipped', 'This image already has a description in the Media library. Nothing was changed.');
    }

    if ($alt === null || $alt === '') {
      delete_post_meta($attachment_id, '_wp_attachment_image_alt');
    } else {
      update_post_meta($attachment_id, '_wp_attachment_image_alt', $alt);
    }
    return $this->action_result($action_id, $type, 'applied', sprintf('Saved the description of "%s" in the Media library.', get_the_title($attachment_id)),
      ['attachmentId' => $attachment_id],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['attachmentId' => $attachment_id, 'alt' => $old === '' ? null : $old, 'restore' => true]]);
  }

  /**
   * "Discourage search engines from indexing this site" (Settings > Reading), the setting behind
   * a robots.txt that blocks everything and a noindex tag on every page. The dashboard only
   * asks to show the site, after the owner confirmed it is live; hiding it again is the undo.
   */
  private function apply_search_visibility_action($action_id, $payload) {
    $type = 'set_search_visibility';
    $restoring = !empty($payload['restore']);
    if (!isset($payload['visible']) || !is_bool($payload['visible'])) {
      return $this->action_result($action_id, $type, 'failed', 'No visibility given. Nothing was changed.');
    }
    $visible = $payload['visible'];
    if (!$visible && !$restoring) {
      return $this->action_result($action_id, $type, 'failed', 'Hiding the site from search engines is only done by undoing a change. Nothing was changed.');
    }
    $was_visible = (bool) get_option('blog_public');
    if ($was_visible === $visible) {
      return $this->action_result($action_id, $type, 'skipped', $visible ? 'The site is already visible to search engines. Nothing was changed.' : 'The site is already hidden from search engines. Nothing was changed.', ['searchVisible' => $visible]);
    }
    update_option('blog_public', $visible ? '1' : '0');
    return $this->action_result($action_id, $type, 'applied',
      $visible ? 'Search engines may now index the site (Settings > Reading).' : 'Search engines are asked to stay away again (Settings > Reading).',
      ['searchVisible' => $visible],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['visible' => $was_visible, 'restore' => true]]);
  }

  /**
   * Media pages (1.26): since WordPress 6.4 a core setting decides whether every Media Library file gets its own
   * page. Sites that upgraded keep them on; they are thin pages that compete with the real ones in search. The dashboard
   * asks to turn them off after the owner confirmed; turning them on again is the undo.
   */
  private function attachment_pages_supported() {
    return version_compare(get_bloginfo('version'), '6.4', '>=');
  }

  private function apply_attachment_pages_action($action_id, $payload) {
    $type = 'set_attachment_pages';
    $restoring = !empty($payload['restore']);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether media pages should be on. Nothing was changed.');
    }
    if (!$this->attachment_pages_supported()) {
      return $this->action_result($action_id, $type, 'failed', 'WordPress 6.4 or newer is needed to switch media pages off. Nothing was changed.');
    }
    $enabled = $payload['enabled'];
    if ($enabled && !$restoring) {
      return $this->action_result($action_id, $type, 'failed', 'Turning media pages on is only done by undoing a change. Nothing was changed.');
    }
    $was = get_option('wp_attachment_pages_enabled') === '1' || get_option('wp_attachment_pages_enabled') === 1;
    if ($was === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Media pages are already on. Nothing was changed.' : 'Media pages are already off. Nothing was changed.', ['attachmentPages' => $enabled]);
    }
    update_option('wp_attachment_pages_enabled', $enabled ? '1' : '0');
    return $this->action_result($action_id, $type, 'applied',
      $enabled ? 'Media files have their own pages again (Settings > Media).' : 'Media files no longer have their own pages: their address now opens the file itself.',
      ['attachmentPages' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $was, 'restore' => true]]);
  }

  /** Thin archives (1.28): on/off. Date archives, and the author archive of a single-author site, ask search engines not to index them. */
  const ARCHIVE_NOINDEX_OPTION = 'getsafe360_archive_noindex';

  /** True while only one person has published posts: their author page repeats the blog. */
  private function single_author_site() {
    $authors = get_users(['has_published_posts' => true, 'fields' => 'ID', 'number' => 2]);
    return count($authors) <= 1;
  }

  /** wp_robots filter (WordPress 5.7+): noindex for date archives and a single author's archive. */
  public function filter_archive_robots($robots) {
    if (!get_option(self::ARCHIVE_NOINDEX_OPTION) || $this->seo_plugin() !== null || !is_array($robots)) return $robots;
    if (is_date() || (is_author() && $this->single_author_site())) {
      unset($robots['index'], $robots['max-image-preview']);
      $robots['noindex'] = true;
      $robots['follow'] = true;
    }
    return $robots;
  }

  /** Feeds nobody should find in search (1.34): comment feeds and search-result feeds get an X-Robots-Tag noindex header. The main post feed stays as it is. */
  public function filter_feed_headers($headers) {
    if (!get_option(self::ARCHIVE_NOINDEX_OPTION) || $this->seo_plugin() !== null || !is_array($headers) || !is_feed()) return $headers;
    if (is_comment_feed() || is_search()) $headers['X-Robots-Tag'] = 'noindex';
    return $headers;
  }

  /** A single author's page is noindex, so it leaves the sitemap too (a noindex page in a sitemap sends mixed signals). */
  public function filter_archive_sitemap_provider($provider, $name) {
    if ($name === 'users' && get_option(self::ARCHIVE_NOINDEX_OPTION) && $this->seo_plugin() === null && $this->single_author_site()) return false;
    return $provider;
  }

  private function apply_archive_noindex_action($action_id, $payload) {
    $type = 'set_archive_noindex';
    $previous = (bool) get_option(self::ARCHIVE_NOINDEX_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether thin archives should stay out of search results. Nothing was changed.', ['archiveNoindex' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled) {
      if (version_compare(get_bloginfo('version'), '5.7', '<')) {
        return $this->action_result($action_id, $type, 'failed', 'WordPress 5.7 or newer is needed for this. Nothing was changed.', ['archiveNoindex' => $previous]);
      }
      if ($this->seo_plugin() !== null) {
        return $this->action_result($action_id, $type, 'failed', 'Your SEO plugin controls which archives search engines index. Change it there. Nothing was changed.', ['archiveNoindex' => $previous]);
      }
      if (!get_option('blog_public')) {
        return $this->action_result($action_id, $type, 'failed', 'Search engines are already asked to skip the whole site (Settings > Reading). Nothing was changed.', ['archiveNoindex' => $previous]);
      }
    }
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Thin archives already stay out of search results. Nothing was changed.' : 'Archives are already indexed as before. Nothing was changed.', ['archiveNoindex' => $enabled]);
    }
    if ($enabled) {
      update_option(self::ARCHIVE_NOINDEX_OPTION, 1, true);
    } else {
      delete_option(self::ARCHIVE_NOINDEX_OPTION);
    }
    $message = $enabled
      ? 'Date archives' . ($this->single_author_site() ? ' and the author page' : '') . ' now ask search engines not to index them, and so do comment feeds. Links on them are still followed.'
      : 'Archives are indexed as before.';
    return $this->action_result($action_id, $type, 'applied', $message, ['archiveNoindex' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /**
   * Crawler revalidation (1.29): on/off. Pages say when they last changed (Last-Modified) and answer a
   * crawler that already has that version with a short 304, so search and AI crawlers spend their visits
   * on pages that changed. Visitors always get the full page.
   */
  const CONDITIONAL_GET_OPTION = 'getsafe360_conditional_get';
  const CHANGE_STAMP_OPTION = 'getsafe360_change_stamp';
  const CRAWLER_AGENTS = '/(googlebot|bingbot|msnbot|applebot|duckduckbot|baiduspider|yandex(bot)?|gptbot|oai-searchbot|chatgpt-user|claudebot|claude-searchbot|perplexitybot|ccbot)/i';

  /** Anything that can change what a page shows moves the stamp, so a 304 is never served for an out-of-date page. */
  private function watch_content_changes() {
    foreach (['save_post', 'deleted_post', 'wp_update_nav_menu', 'wp_update_nav_menu_item', 'customize_save_after', 'switch_theme',
              'activated_plugin', 'deactivated_plugin', 'upgrader_process_complete', 'comment_post', 'edit_comment', 'deleted_comment',
              'transition_comment_status', 'update_option_sidebars_widgets', 'update_option_blogname', 'update_option_blogdescription',
              'update_option_show_on_front', 'update_option_page_on_front', 'update_option_page_for_posts', 'edited_term', 'delete_term'] as $hook) {
      add_action($hook, [$this, 'touch_change_stamp']);
    }
    add_action('updated_option', function ($name) {
      if (is_string($name) && (strpos($name, 'widget_') === 0 || strpos($name, 'theme_mods_') === 0)) $this->touch_change_stamp();
    });
  }

  public function touch_change_stamp() {
    if (!get_option(self::CONDITIONAL_GET_OPTION)) return;
    $now = time();
    if ((int) get_option(self::CHANGE_STAMP_OPTION, 0) >= $now) return;
    update_option(self::CHANGE_STAMP_OPTION, $now, true);
  }

  /** True for a request whose page is the same for everyone: a public front-end page, no login, no cart, no password. */
  private function conditional_get_applies() {
    if (is_admin() || is_user_logged_in() || is_404() || is_search() || is_feed() || is_preview() || is_embed() || is_robots()) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? '', ['GET', 'HEAD'], true)) return false;
    if (is_singular() && post_password_required()) return false;
    foreach (array_keys($_COOKIE) as $name) {
      if (preg_match('/^(wp-postpass_|comment_author_|woocommerce_|wordpress_logged_in)/', (string) $name)) return false;
    }
    return true;
  }

  /** wp_headers filter: Last-Modified, a revalidation rule, and a 304 for crawlers that already have the page. */
  public function filter_conditional_headers($headers) {
    if (!get_option(self::CONDITIONAL_GET_OPTION) || !is_array($headers)) return $headers;
    foreach (['Last-Modified', 'ETag'] as $name) if (isset($headers[$name])) return $headers; // a cache or another plugin already decides
    if (!$this->conditional_get_applies()) return $headers;
    $stamp = (int) get_option(self::CHANGE_STAMP_OPTION, 0);
    if ($stamp <= 0) return $headers;
    $headers['Last-Modified'] = gmdate('D, d M Y H:i:s', $stamp) . ' GMT';
    if (!isset($headers['Cache-Control'])) $headers['Cache-Control'] = 'max-age=0, must-revalidate';
    $agent = isset($_SERVER['HTTP_USER_AGENT']) ? sanitize_text_field(wp_unslash($_SERVER['HTTP_USER_AGENT'])) : '';
    $since = isset($_SERVER['HTTP_IF_MODIFIED_SINCE']) ? strtotime(sanitize_text_field(wp_unslash($_SERVER['HTTP_IF_MODIFIED_SINCE']))) : false;
    if ($since !== false && $since >= $stamp && !isset($_SERVER['HTTP_IF_NONE_MATCH']) && $agent !== '' && preg_match(self::CRAWLER_AGENTS, $agent)) {
      status_header(304);
      if (!headers_sent()) foreach ($headers as $name => $value) header($name . ': ' . $value);
      // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the plugin's own hook, so tests can keep running.
      if (apply_filters('getsafe360_exit_after_304', true)) exit;
    }
    return $headers;
  }

  private function apply_conditional_get_action($action_id, $payload) {
    $type = 'set_conditional_get';
    $previous = (bool) get_option(self::CONDITIONAL_GET_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether crawlers should be able to check for changes. Nothing was changed.', ['conditionalGet' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled && class_exists('WooCommerce')) {
      return $this->action_result($action_id, $type, 'failed', 'Shops change prices and stock without editing a page, so this stays off on WooCommerce sites. Nothing was changed.', ['conditionalGet' => $previous]);
    }
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Crawlers can already check for changes. Nothing was changed.' : 'Crawler revalidation is already off. Nothing was changed.', ['conditionalGet' => $enabled]);
    }
    if ($enabled) {
      update_option(self::CONDITIONAL_GET_OPTION, 1, true);
      update_option(self::CHANGE_STAMP_OPTION, time(), true);
    } else {
      delete_option(self::CONDITIONAL_GET_OPTION);
      delete_option(self::CHANGE_STAMP_OPTION);
    }
    $message = $enabled
      ? 'Pages now say when they last changed, and search and AI crawlers that already have the current version get a short "not modified" answer.'
      : 'Pages no longer send a change date or answer "not modified".';
    return $this->action_result($action_id, $type, 'applied', $message, ['conditionalGet' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /**
   * Social image per page (1.30): a card drawn from the page's own title, for posts and pages that have
   * no featured image. Stored in the Media Library; the page records which one in post meta. The featured
   * image and the page's content are never touched. Needs social tags to be on, which print the picture.
   */
  const PAGE_CARD_POST_META = '_getsafe360_social_image';
  const PAGE_CARD_FILE_META = '_getsafe360_page_card';
  const PAGE_CARD_BATCH_MAX = 5;

  /** The page's own card, or null when it has none or the file was deleted. */
  private function page_card_url($post_id) {
    $id = (int) get_post_meta($post_id, self::PAGE_CARD_POST_META, true);
    if (!$id || !get_post_meta($id, self::PAGE_CARD_FILE_META, true)) return null;
    $url = wp_get_attachment_url($id);
    return $url ? $url : null;
  }

  /** Removes a page's card: the post meta and the Media Library file this plugin added. */
  private function remove_page_card($post_id) {
    $id = (int) get_post_meta($post_id, self::PAGE_CARD_POST_META, true);
    delete_post_meta($post_id, self::PAGE_CARD_POST_META);
    if ($id && get_post_meta($id, self::PAGE_CARD_FILE_META, true)) wp_delete_attachment($id, true);
  }

  /** A deleted page takes its card with it. */
  public function delete_page_card_with_post($post_id) {
    if (get_post_meta($post_id, self::PAGE_CARD_POST_META, true)) $this->remove_page_card($post_id);
  }

  /** Newest published posts and pages with no featured image and no card yet: what the dashboard offers to draw cards for. */
  private function page_card_candidates($limit = 20) {
    $ids = get_posts(['post_type' => ['post', 'page'], 'post_status' => 'publish', 'has_password' => false, 'fields' => 'ids',
      'posts_per_page' => 60, 'orderby' => 'modified', 'order' => 'DESC', 'no_found_rows' => true]);
    $out = [];
    foreach ($ids as $id) {
      if (has_post_thumbnail($id) || $this->page_card_url($id)) continue;
      $title = trim(wp_strip_all_tags(html_entity_decode(get_the_title($id), ENT_QUOTES, 'UTF-8')));
      if ($title === '') continue;
      $out[] = ['id' => (int) $id, 'title' => mb_substr($title, 0, 120), 'url' => get_permalink($id)];
      if (count($out) >= $limit) break;
    }
    return $out;
  }

  private function apply_page_social_images_action($action_id, $payload) {
    $type = 'set_page_social_images';
    $fail = function ($message) use ($action_id, $type) {
      return $this->action_result($action_id, $type, 'failed', $message . ' Nothing was changed.', ['pageCards' => $this->page_card_count()]);
    };
    // Removing (also the undo of a creation): only cards this plugin made.
    if (isset($payload['remove'])) {
      if (!is_array($payload['remove']) || count($payload['remove']) > 200) return $fail('The list of pages is not valid.');
      $removed = 0;
      foreach ($payload['remove'] as $post_id) {
        $post_id = (int) $post_id;
        if ($post_id > 0 && $this->page_card_url($post_id) !== null) { $this->remove_page_card($post_id); $removed++; }
      }
      if (!$removed) return $this->action_result($action_id, $type, 'skipped', 'None of these pages has a card. Nothing was changed.', ['pageCards' => $this->page_card_count()]);
      return $this->action_result($action_id, $type, 'applied', $removed . ' social image' . ($removed === 1 ? '' : 's') . ' removed.', ['pageCards' => $this->page_card_count()]);
    }
    if (!isset($payload['images']) || !is_array($payload['images']) || !$payload['images'] || count($payload['images']) > self::PAGE_CARD_BATCH_MAX) {
      return $fail('Send between 1 and ' . self::PAGE_CARD_BATCH_MAX . ' images at a time.');
    }
    if (!get_option(self::SOCIAL_TAGS_OPTION)) return $fail('Social sharing tags are off, so a page image would not be shown. Switch them on first.');
    $created = [];
    $skipped = 0;
    foreach ($payload['images'] as $item) {
      $post_id = is_array($item) ? (int) ($item['postId'] ?? 0) : 0;
      $post = $post_id ? get_post($post_id) : null;
      if (!$post || $post->post_status !== 'publish' || !in_array($post->post_type, ['post', 'page'], true) || post_password_required($post)
        || has_post_thumbnail($post_id) || $this->page_card_url($post_id) !== null) { $skipped++; continue; }
      $stored = $this->store_card_image($item['image'] ?? null, 'Social image: ' . mb_substr(wp_strip_all_tags($post->post_title), 0, 80), self::PAGE_CARD_FILE_META);
      if (!is_int($stored)) { $skipped++; continue; }
      update_post_meta($post_id, self::PAGE_CARD_POST_META, $stored);
      $created[] = $post_id;
    }
    if (!$created) return $fail('None of the pages could get an image (they may have one already).');
    $message = count($created) . ' page' . (count($created) === 1 ? ' now shares' : 's now share') . ' with its own image.' . ($skipped ? ' ' . $skipped . ' skipped.' : '');
    return $this->action_result($action_id, $type, 'applied', $message, ['pageCards' => $this->page_card_count(), 'created' => $created],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['remove' => $created]]);
  }

  /** How many pages have a card from this plugin. */
  private function page_card_count() {
    $ids = get_posts(['post_type' => ['post', 'page'], 'post_status' => 'any', 'fields' => 'ids', 'posts_per_page' => 500, 'no_found_rows' => true,
      'meta_key' => self::PAGE_CARD_POST_META]); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key -- capped at 500 posts.
    return count($ids);
  }

  /**
   * Thin tag and category pages (1.31): on/off. A tag or category with only one or two posts repeats
   * those posts on its own page, which search engines index as a near-duplicate. They are asked to skip
   * those pages (links still followed), and the pages leave the XML sitemap. Counts as soon as a third post joins.
   */
  const THIN_TERMS_OPTION = 'getsafe360_thin_terms';
  const THIN_TERM_MIN_POSTS = 3;
  const THIN_TERM_TAXONOMIES = ['category', 'post_tag'];

  /** Tags and categories with fewer posts than the minimum, fewest posts first (at most 500 are read). */
  private function thin_terms() {
    $terms = get_terms(['taxonomy' => self::THIN_TERM_TAXONOMIES, 'hide_empty' => false, 'number' => 500, 'orderby' => 'count', 'order' => 'ASC']);
    if (is_wp_error($terms) || !is_array($terms)) return [];
    return array_values(array_filter($terms, function ($term) { return (int) $term->count < self::THIN_TERM_MIN_POSTS; }));
  }

  /** How many tag and category pages are thin, with a few names to show the owner. */
  private function thin_terms_summary() {
    $thin = $this->thin_terms();
    return ['count' => count($thin), 'minPosts' => self::THIN_TERM_MIN_POSTS,
      'examples' => array_map(function ($term) { return mb_substr(wp_strip_all_tags($term->name), 0, 60); }, array_slice($thin, 0, 5))];
  }

  /** wp_robots filter (WordPress 5.7+): noindex, follow for a tag or category page with too few posts. */
  public function filter_thin_term_robots($robots) {
    if (!get_option(self::THIN_TERMS_OPTION) || $this->seo_plugin() !== null || !is_array($robots)) return $robots;
    if (!is_category() && !is_tag()) return $robots;
    $term = get_queried_object();
    if ($term instanceof WP_Term && in_array($term->taxonomy, self::THIN_TERM_TAXONOMIES, true) && (int) $term->count < self::THIN_TERM_MIN_POSTS) {
      unset($robots['index'], $robots['max-image-preview']);
      $robots['noindex'] = true;
      $robots['follow'] = true;
    }
    return $robots;
  }

  /** A noindex page does not belong in the sitemap (mixed signals): thin terms are left out of the tag and category sitemaps. */
  public function filter_thin_term_sitemap($args, $taxonomy) {
    if (!get_option(self::THIN_TERMS_OPTION) || $this->seo_plugin() !== null || !in_array($taxonomy, self::THIN_TERM_TAXONOMIES, true) || !is_array($args)) return $args;
    $ids = [];
    foreach ($this->thin_terms() as $term) if ($term->taxonomy === $taxonomy) $ids[] = (int) $term->term_id;
    if ($ids) $args['exclude'] = array_values(array_unique(array_merge((array) ($args['exclude'] ?? []), $ids)));
    return $args;
  }

  private function apply_thin_term_noindex_action($action_id, $payload) {
    $type = 'set_thin_term_noindex';
    $previous = (bool) get_option(self::THIN_TERMS_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether thin tag and category pages should stay out of search results. Nothing was changed.', ['thinTermNoindex' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled) {
      if (version_compare(get_bloginfo('version'), '5.7', '<')) {
        return $this->action_result($action_id, $type, 'failed', 'WordPress 5.7 or newer is needed for this. Nothing was changed.', ['thinTermNoindex' => $previous]);
      }
      if ($this->seo_plugin() !== null) {
        return $this->action_result($action_id, $type, 'failed', 'Your SEO plugin controls which tag and category pages search engines index. Change it there. Nothing was changed.', ['thinTermNoindex' => $previous]);
      }
      if (!get_option('blog_public')) {
        return $this->action_result($action_id, $type, 'failed', 'Search engines are already asked to skip the whole site (Settings > Reading). Nothing was changed.', ['thinTermNoindex' => $previous]);
      }
    }
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Thin tag and category pages already stay out of search results. Nothing was changed.' : 'Tag and category pages are already indexed as before. Nothing was changed.', ['thinTermNoindex' => $enabled]);
    }
    if ($enabled) {
      update_option(self::THIN_TERMS_OPTION, 1, true);
    } else {
      delete_option(self::THIN_TERMS_OPTION);
    }
    $message = $enabled
      ? 'Tag and category pages with fewer than ' . self::THIN_TERM_MIN_POSTS . ' posts now ask search engines not to index them, and leave the sitemap. Links on them are still followed. A page counts again as soon as it has ' . self::THIN_TERM_MIN_POSTS . ' posts.'
      : 'Tag and category pages are indexed as before.';
    return $this->action_result($action_id, $type, 'applied', $message, ['thinTermNoindex' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /**
   * Fallback meta description (1.32): on/off. A page with no description (and no SEO plugin) gets one made
   * from its own words: the excerpt, else the first sentences, else the term, author or site description.
   * Descriptions you or the dashboard wrote are never replaced; the page's content is not changed.
   */
  private function fallback_description() {
    $text = '';
    if (is_singular()) {
      $post = get_post(get_queried_object_id());
      if (!$post || post_password_required($post)) return null;
      $text = $post->post_excerpt !== '' ? $post->post_excerpt : strip_shortcodes($post->post_content);
    } elseif (is_category() || is_tag() || is_tax()) {
      $text = term_description();
    } elseif (is_author()) {
      $text = (string) get_the_author_meta('description', (int) get_queried_object_id());
    } elseif (is_front_page() || is_home()) {
      $text = (string) get_bloginfo('description');
    }
    return $this->shorten_description($text);
  }

  /** Plain text of 50 to 155 characters, cut at a sentence or word end; null when there are not enough words. */
  private function shorten_description($text) {
    $text = html_entity_decode(wp_strip_all_tags(str_replace('<', ' <', (string) $text)), ENT_QUOTES, 'UTF-8');
    // Shortcodes of a builder that is switched off are still in the text: leave them out too.
    $text = preg_replace('/\[\/?[A-Za-z][\w-]*(?:\s[^\]]*)?\]/u', ' ', $text);
    $text = trim(preg_replace('/\s+/u', ' ', preg_replace('~https?://\S+~i', '', $text)));
    if (mb_strlen($text) < 50) return null;
    if (mb_strlen($text) <= 155) return $text;
    $cut = mb_substr($text, 0, 155);
    // Prefer to end on a sentence, if that leaves a useful description.
    if (preg_match('/^(.{90,}[.!?])(?=\s|$)/us', $cut, $m)) return $m[1];
    $space = mb_strrpos($cut, ' ');
    return rtrim(mb_substr($cut, 0, $space !== false && $space > 90 ? $space : 154), " ,;:-") . '…';
  }

  private function apply_meta_fallback_action($action_id, $payload) {
    $type = 'set_meta_fallback';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::META_FALLBACK_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether pages without a description should get one. Nothing was changed.', ['metaFallback' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled && $this->seo_plugin() !== null) {
      return $this->action_result($action_id, $type, 'failed', 'Your SEO plugin writes the descriptions. Set them there. Nothing was changed.', ['metaFallback' => $previous]);
    }
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Pages without a description already get one. Nothing was changed.' : 'The fallback description is already off. Nothing was changed.', ['metaFallback' => $enabled]);
    }
    if ($enabled) {
      update_option(self::META_FALLBACK_OPTION, 1, true);
    } else {
      delete_option(self::META_FALLBACK_OPTION);
    }
    $message = $enabled
      ? 'Pages without a meta description now get one made from their own words (excerpt or first sentences). Descriptions that exist are never replaced.'
      : 'Pages without a description are left without one again.';
    return $this->action_result($action_id, $type, 'applied', $message, ['metaFallback' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  private function apply_title_fallback_action($action_id, $payload) {
    $type = 'set_title_fallback';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::TITLE_FALLBACK_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether pages without a title should get one. Nothing was changed.', ['titleFallback' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled && $this->seo_plugin() !== null) {
      return $this->action_result($action_id, $type, 'failed', 'Your SEO plugin writes the titles. Set them there. Nothing was changed.', ['titleFallback' => $previous]);
    }
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Pages without a title already get one. Nothing was changed.' : 'The fallback title is already off. Nothing was changed.', ['titleFallback' => $enabled]);
    }
    if ($enabled) {
      update_option(self::TITLE_FALLBACK_OPTION, 1, true);
    } else {
      delete_option(self::TITLE_FALLBACK_OPTION);
    }
    $message = $enabled
      ? 'Pages without a title tag now get one, built the way WordPress builds titles (page title and site name). Titles that exist are never replaced.'
      : 'Pages without a title tag are left without one again.';
    return $this->action_result($action_id, $type, 'applied', $message, ['titleFallback' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  private function apply_viewport_action($action_id, $payload) {
    $type = 'set_viewport';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::VIEWPORT_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether pages without a viewport tag should get one. Nothing was changed.', ['viewport' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Pages without a viewport tag already get one. Nothing was changed.' : 'The viewport tag is already off. Nothing was changed.', ['viewport' => $enabled]);
    }
    if ($enabled) {
      update_option(self::VIEWPORT_OPTION, 1, true);
    } else {
      delete_option(self::VIEWPORT_OPTION);
    }
    $message = $enabled
      ? 'Pages without a viewport tag now get the standard one (width=device-width, initial-scale=1), so phones show them at their real width. A viewport tag that exists is never replaced.'
      : 'Pages without a viewport tag are left without one again.';
    return $this->action_result($action_id, $type, 'applied', $message, ['viewport' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  private function apply_hreflang_default_action($action_id, $payload) {
    $type = 'set_hreflang_default';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::HREFLANG_DEFAULT_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether pages that link language versions should get an x-default. Nothing was changed.', ['hreflangDefault' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Language versions already get an x-default. Nothing was changed.' : 'The x-default is already off. Nothing was changed.', ['hreflangDefault' => $enabled]);
    }
    if ($enabled) {
      update_option(self::HREFLANG_DEFAULT_OPTION, 1, true);
    } else {
      delete_option(self::HREFLANG_DEFAULT_OPTION);
    }
    $message = $enabled
      ? 'Pages that link their language versions now also name the version in your site language as the default (x-default) for visitors in other languages. An x-default that exists is never replaced.'
      : 'Pages that link language versions are left without an added x-default again.';
    return $this->action_result($action_id, $type, 'applied', $message, ['hreflangDefault' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  private function apply_favicon_action($action_id, $payload) {
    $type = 'set_favicon';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::FAVICON_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether pages without an icon should use the site logo. Nothing was changed.', ['favicon' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Pages without an icon already use the site logo. Nothing was changed.' : 'The logo icon is already off. Nothing was changed.', ['favicon' => $enabled]);
    }
    if ($enabled) {
      update_option(self::FAVICON_OPTION, 1, true);
    } else {
      delete_option(self::FAVICON_OPTION);
    }
    $message = $enabled
      ? 'Sites without a site icon now use their logo (Appearance → Customize) as the icon in browser tabs and search results. A site icon you set later, or any icon link a theme prints, always wins.'
      : 'The logo is no longer used as the site icon.';
    return $this->action_result($action_id, $type, 'applied', $message, ['favicon' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  const REDIRECTS_OPTION = 'getsafe360_redirects';
  const REDIRECTS_MAX = 200;

  /** A site path for a redirect rule: "/old-page", no query, no host, no trailing slash; null if unusable. */
  private function clean_redirect_path($value) {
    if (!is_string($value)) return null;
    $value = trim($value);
    if ($value === '' || $value[0] !== '/' || strpos($value, '//') === 0 || strpos($value, '\\') !== false || strlen($value) > 300) return null;
    if (preg_match('/[\x00-\x1f\x7f]/', $value)) return null;
    $path = wp_parse_url($value, PHP_URL_PATH);
    if (!is_string($path) || $path === '' || $path[0] !== '/') return null;
    if (preg_match('#^/(wp-admin|wp-json|wp-login\.php|wp-includes|wp-content)(/|$)#i', $path)) return null;
    return $path === '/' ? '/' : untrailingslashit($path);
  }

  /** Where a missing address should go, or null. Only exact paths the owner approved. */
  public function redirect_target_for($path) {
    $rules = get_option(self::REDIRECTS_OPTION, []);
    $path = $this->clean_redirect_path($path);
    return $path !== null && is_array($rules) && isset($rules[$path]) && is_string($rules[$path]) ? $rules[$path] : null;
  }

  /** 301 for addresses that would otherwise be a 404. Pages that exist are never touched. */
  public function maybe_redirect() {
    if (!is_404()) return;
    $request = isset($_SERVER['REQUEST_URI']) ? wp_unslash($_SERVER['REQUEST_URI']) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- only parsed into a path and looked up in a fixed list.
    $path = is_string($request) ? wp_parse_url($request, PHP_URL_PATH) : null;
    if (!is_string($path)) return;
    $base = (string) wp_parse_url(home_url(), PHP_URL_PATH);
    if ($base !== '' && strpos($path, $base) === 0) $path = substr($path, strlen($base));
    $target = $this->redirect_target_for(rawurldecode($path));
    if ($target === null) return;
    if (wp_safe_redirect(home_url($target), 301, 'GetSafe 360 AI')) exit;
  }

  /**
   * One 301 rule from a missing address to a page of this site (connector 1.18). Refuses an
   * address that has a page, chains and loops, and more than 200 rules; undo restores the
   * previous target or removes the rule.
   */
  private function apply_redirect_action($action_id, $payload) {
    $type = 'set_redirect';
    $restoring = !empty($payload['restore']);
    $from = $this->clean_redirect_path(isset($payload['from']) ? $payload['from'] : null);
    if ($from === null || $from === '/') {
      return $this->action_result($action_id, $type, 'failed', 'The old address is not a usable path on this site. Nothing was changed.');
    }
    $rules = get_option(self::REDIRECTS_OPTION, []);
    if (!is_array($rules)) $rules = [];
    $old = isset($rules[$from]) && is_string($rules[$from]) ? $rules[$from] : null;

    $to = array_key_exists('to', $payload) ? $payload['to'] : null;
    if ($to !== null) {
      $to = $this->clean_redirect_path($to);
      if ($to === null) return $this->action_result($action_id, $type, 'failed', 'The new address is not a usable path on this site. Nothing was changed.');
    } elseif (!$restoring) {
      return $this->action_result($action_id, $type, 'failed', 'No new address given. Nothing was changed.');
    }

    if ($to !== null && !$restoring) {
      if ($to === $from) return $this->action_result($action_id, $type, 'failed', 'The old and new address are the same. Nothing was changed.');
      if ($this->post_for_path($from)) return $this->action_result($action_id, $type, 'failed', 'A page exists at the old address, so it is not redirected. Nothing was changed.');
      if (isset($rules[$to]) || in_array($from, $rules, true)) return $this->action_result($action_id, $type, 'failed', 'That would chain two redirects. Nothing was changed.');
      if ($old === null && count($rules) >= self::REDIRECTS_MAX) return $this->action_result($action_id, $type, 'failed', sprintf('There are already %d redirects. Nothing was changed.', self::REDIRECTS_MAX));
    }

    if ($to === null) {
      unset($rules[$from]);
    } else {
      $rules[$from] = $to;
    }
    if (empty($rules)) {
      delete_option(self::REDIRECTS_OPTION);
    } else {
      update_option(self::REDIRECTS_OPTION, $rules, false);
    }
    $message = $to === null ? sprintf('Removed the redirect from %s.', $from) : sprintf('Redirects %s to %s with a 301 while the old address stays missing.', $from, $to);
    return $this->action_result($action_id, $type, 'applied', $message, ['from' => $from],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['from' => $from, 'to' => $old, 'restore' => true]]);
  }

  private function apply_page_jsonld_action($action_id, $payload) {
    $type = 'set_page_jsonld';
    $key = isset($payload['key']) ? (string) $payload['key'] : '';
    if (!in_array($key, self::PAGE_JSONLD_KEYS, true)) {
      return $this->action_result($action_id, $type, 'failed', 'Unknown structured data type. Nothing was changed.');
    }
    $post_id = isset($payload['postId']) ? absint($payload['postId']) : $this->post_for_path(isset($payload['path']) ? $payload['path'] : '');
    if (!$post_id || !get_post($post_id) || get_post_status($post_id) !== 'publish') {
      return $this->action_result($action_id, $type, 'failed', 'No published page found for this address. Nothing was changed.');
    }
    if (!array_key_exists('jsonld', $payload)) {
      return $this->action_result($action_id, $type, 'failed', 'No structured data given. Nothing was changed.');
    }
    $stored = get_post_meta($post_id, self::PAGE_JSONLD_KEY, true);
    $blocks = is_string($stored) && $stored !== '' ? json_decode($stored, true) : [];
    if (!is_array($blocks)) $blocks = [];
    $old = isset($blocks[$key]) ? $blocks[$key] : null;

    if ($payload['jsonld'] === null) {
      unset($blocks[$key]);
    } else {
      $clean = $this->clean_page_jsonld($key, $payload['jsonld'], !empty($payload['restore']));
      if (is_string($clean)) return $this->action_result($action_id, $type, 'failed', $clean . ' Nothing was changed.');
      $blocks[$key] = $clean;
    }
    if ($blocks) {
      update_post_meta($post_id, self::PAGE_JSONLD_KEY, wp_slash(wp_json_encode($blocks, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)));
    } else {
      delete_post_meta($post_id, self::PAGE_JSONLD_KEY);
    }
    $message = $payload['jsonld'] === null ? 'The structured data was removed from this page.' : 'This page now carries the reviewed structured data.';
    return $this->action_result($action_id, $type, 'applied', $message, ['postId' => $post_id, 'key' => $key],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['postId' => $post_id, 'key' => $key, 'jsonld' => $old, 'restore' => true]]);
  }

  /** Prints the reviewed blocks of the page being viewed. JSON encoded so nothing can close the script tag. */
  public function output_page_jsonld() {
    if (!is_singular() || !$this->is_front_html_request()) return;
    $id = get_queried_object_id();
    $post = $id ? get_post($id) : null;
    if (!$post || post_password_required($post)) return;
    $stored = get_post_meta($id, self::PAGE_JSONLD_KEY, true);
    $blocks = is_string($stored) && $stored !== '' ? json_decode($stored, true) : null;
    if (!is_array($blocks)) return;
    foreach (self::PAGE_JSONLD_KEYS as $key) {
      if (empty($blocks[$key]) || !is_array($blocks[$key])) continue;
      $json = wp_json_encode($blocks[$key], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
      if ($json) wp_print_inline_script_tag($json, ['type' => 'application/ld+json']);
    }
  }

  /** Stored heading fix: on/off and the measured look of the headings it demotes. */
  private function get_heading_fix() {
    $value = get_option(self::HEADING_FIX_OPTION, []);
    return is_array($value) ? $value : [];
  }

  /**
   * The theme's H1 rules rewritten for the demoted headings, as the platform read them in a browser.
   * Kept only when it cannot leave the style element or load anything: no "<" or backslash, no
   * @import, expression(), javascript:, behavior or -moz-binding, under 16 KB, and about h2.gs360-h1.
   */
  private function clean_heading_css($css) {
    if (!is_string($css) || $css === '' || strlen($css) > self::HEADING_CSS_MAX) return '';
    if (preg_match('/[<\\\\]|@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding/i', $css)) return '';
    return strpos($css, 'h2.gs360-h1') !== false ? $css : '';
  }

  /** The theme's H1 look for demoted headings, as a registered and enqueued stylesheet with inline CSS. */
  public function enqueue_heading_css() {
    $fix = $this->get_heading_fix();
    if (empty($fix['enabled']) || !$this->output_enhancement_supported()) return;
    $css = $this->clean_heading_css(isset($fix['css']) ? $fix['css'] : '');
    if ($css === '') return;
    wp_register_style('getsafe360-heading-fix', false, [], self::VERSION);
    wp_enqueue_style('getsafe360-heading-fix');
    wp_add_inline_style('getsafe360-heading-fix', $css);
  }

  /** Keeps the page's first H1 and turns later ones into H2s that keep the look measured for them. */
  public function demote_extra_h1($html) {
    if (!is_string($html) || stripos($html, '<h1') === false) return $html;
    $seen = 0;
    $demoted = 0;
    $demote = function ($m) use (&$demoted, &$seen) {
      $seen++;
      if ($seen === 1) return $m[0];
      $demoted++;
      $attrs = isset($m[1]) ? $m[1] : '';
      if (preg_match('/\bclass\s*=\s*(["\'])(.*?)\1/is', $attrs)) {
        $attrs = preg_replace('/\bclass\s*=\s*(["\'])(.*?)\1/is', 'class=$1$2 gs360-h1$1', $attrs, 1);
      } else {
        $attrs .= ' class="gs360-h1"';
      }
      return '<h2' . $attrs . '>' . $m[2] . '</h2>';
    };
    // Only real markup: scripts, styles, textareas, templates and comments keep their text as written.
    $parts = preg_split('/(<script\b.*?<\/script\s*>|<style\b.*?<\/style\s*>|<textarea\b.*?<\/textarea\s*>|<template\b.*?<\/template\s*>|<!--.*?-->)/is', $html, -1, PREG_SPLIT_DELIM_CAPTURE);
    if (!is_array($parts)) return $html;
    foreach ($parts as $i => $part) {
      if ($i % 2 === 1) continue;
      $replaced = preg_replace_callback('/<h1(\s[^>]*)?>(.*?)<\/h1\s*>/is', $demote, $part);
      if (is_string($replaced)) $parts[$i] = $replaced;
    }
    return $demoted === 0 ? $html : implode('', $parts);
  }

  /** The site's language as a language tag, such as de-DE or en-US. */
  private function page_language_tag() {
    $locale = function_exists('determine_locale') ? determine_locale() : get_locale();
    $tag = str_replace('_', '-', (string) $locale);
    return preg_match('/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/', $tag) ? $tag : '';
  }

  /** Adds lang to the <html> tag of a page that has none. */
  public function add_page_language($html) {
    if (!is_string($html)) return $html;
    $tag = $this->page_language_tag();
    if ($tag === '' || !preg_match('/<html\b[^>]*>/i', $html, $m, PREG_OFFSET_CAPTURE)) return $html;
    // Only the document's own tag, and only when it names no language yet (lang or xml:lang).
    if (preg_match('/\s(?:xml:)?lang\s*=/i', $m[0][0])) return $html;
    $with = preg_replace_callback('/<html\b/i', function ($x) use ($tag) { return $x[0] . ' lang="' . esc_attr($tag) . '"'; }, $m[0][0], 1);
    return substr($html, 0, $m[0][1]) . $with . substr($html, $m[0][1] + strlen($m[0][0]));
  }

  private function apply_page_language_action($action_id, $payload) {
    $type = 'set_page_language';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::PAGE_LANGUAGE_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether pages without a language should get one. Nothing was changed.', ['pageLanguage' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled && $this->page_language_tag() === '') {
      return $this->action_result($action_id, $type, 'failed', 'The site language is not set to a usable value. Choose it under Settings → General. Nothing was changed.', ['pageLanguage' => $previous]);
    }
    if ($enabled) {
      update_option(self::PAGE_LANGUAGE_OPTION, 1, true);
    } else {
      delete_option(self::PAGE_LANGUAGE_OPTION);
    }
    $message = $enabled
      ? 'Pages whose <html> tag names no language now get the site language (' . $this->page_language_tag() . '). Pages that already name one are left alone.'
      : 'Page language is off.';
    return $this->action_result($action_id, $type, 'applied', $message, ['pageLanguage' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /**
   * Repairs the mistakes that make JSON-LD unreadable: a byte order mark, comment or CDATA wrappers, comments,
   * trailing commas and raw line breaks inside strings. A block that cannot be repaired is left exactly as it was,
   * and a valid block is never touched. Returns null when the text is not repairable.
   */
  private function repair_json($text) {
    $text = trim(preg_replace('/^\xEF\xBB\xBF/', '', $text));
    $text = trim(preg_replace(['/^<!--/', '/-->$/', '/^\/\/\s*<!\[CDATA\[/', '/^<!\[CDATA\[/', '/\]\]>$/', '/\/\/\s*\]\]>$/'], '', $text));
    $out = '';
    $in_string = false;
    $n = strlen($text);
    for ($i = 0; $i < $n; $i++) {
      $c = $text[$i];
      if ($in_string) {
        if ($c === '\\') { $out .= $c . ($i + 1 < $n ? $text[++$i] : ''); continue; }
        if ($c === '"') { $in_string = false; $out .= $c; continue; }
        $code = ord($c);
        if ($code < 0x20) {
          $out .= $c === "\n" ? '\\n' : ($c === "\r" ? '\\r' : ($c === "\t" ? '\\t' : sprintf('\\u%04x', $code)));
          continue;
        }
        $out .= $c;
        continue;
      }
      if ($c === '"') { $in_string = true; $out .= $c; continue; }
      if ($c === '/' && $i + 1 < $n && $text[$i + 1] === '/') {
        while ($i < $n && $text[$i] !== "\n") $i++;
        continue;
      }
      if ($c === '/' && $i + 1 < $n && $text[$i + 1] === '*') {
        $end = strpos($text, '*/', $i + 2);
        if ($end === false) return null;
        $i = $end + 1;
        continue;
      }
      if ($c === ',') {
        $j = $i + 1;
        while ($j < $n && ctype_space($text[$j])) $j++;
        if ($j < $n && ($text[$j] === '}' || $text[$j] === ']')) continue; // trailing comma
      }
      $out .= $c;
    }
    if ($in_string) return null;
    $data = json_decode($out, true);
    if (json_last_error() !== JSON_ERROR_NONE || !is_array($data)) return null;
    return wp_json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
  }

  /** Repairs invalid JSON-LD blocks in a finished page. */
  public function repair_schema_blocks($html) {
    if (!is_string($html) || stripos($html, 'ld+json') === false) return $html;
    $out = preg_replace_callback('/(<script\b[^>]*type\s*=\s*["\']application\/ld\+json["\'][^>]*>)(.*?)(<\/script\s*>)/is', function ($m) {
      $body = trim($m[2]);
      if ($body === '') return $m[0];
      json_decode($body);
      if (json_last_error() === JSON_ERROR_NONE) return $m[0];
      $fixed = $this->repair_json($body);
      return $fixed === null ? $m[0] : $m[1] . $fixed . $m[3];
    }, $html);
    return is_string($out) ? $out : $html;
  }

  private function apply_schema_repair_action($action_id, $payload) {
    $type = 'set_schema_repair';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::SCHEMA_REPAIR_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether broken structured data should be repaired. Nothing was changed.', ['schemaRepair' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled) {
      update_option(self::SCHEMA_REPAIR_OPTION, 1, true);
    } else {
      delete_option(self::SCHEMA_REPAIR_OPTION);
    }
    $message = $enabled
      ? 'Structured data with common mistakes (trailing commas, comments, raw line breaks) is now repaired as the page is sent. The plugin or theme that writes it is not changed, and blocks that cannot be repaired stay as they were.'
      : 'Structured data repair is off.';
    return $this->action_result($action_id, $type, 'applied', $message, ['schemaRepair' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /** The title a page's main heading should carry, or '' when the page is not one that should get one. */
  private function h1_fallback_title() {
    if (is_singular()) {
      $post = get_post(get_queried_object_id());
      if (!$post || $post->post_status !== 'publish' || $post->post_password) return '';
      return trim(wp_strip_all_tags(get_the_title($post)));
    }
    return trim(wp_strip_all_tags(get_bloginfo('name')));
  }

  /** Adds a visually hidden H1 after <body> when the finished page has none. Whole pages only: a response sent in parts is left alone. */
  public function add_missing_h1($html) {
    if (!is_string($html) || stripos($html, '<body') === false) return $html;
    // Only real markup counts: scripts, styles, templates and comments may mention <h1 without being one.
    $parts = preg_split('/(<script\b.*?<\/script\s*>|<style\b.*?<\/style\s*>|<textarea\b.*?<\/textarea\s*>|<template\b.*?<\/template\s*>|<!--.*?-->)/is', $html, -1, PREG_SPLIT_DELIM_CAPTURE);
    if (!is_array($parts)) return $html;
    foreach ($parts as $i => $part) {
      if ($i % 2 === 0 && preg_match('/<h1[\s>]/i', $part)) return $html;
    }
    $title = $this->h1_fallback_title();
    if ($title === '') return $html;
    $style = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0';
    $tag = '<h1 class="gs360-h1-fallback" style="' . esc_attr($style) . '">' . esc_html($title) . '</h1>';
    $out = preg_replace_callback('/<body\b[^>]*>/i', function ($m) use ($tag) { return $m[0] . $tag; }, $html, 1);
    return is_string($out) ? $out : $html;
  }

  private function apply_h1_fallback_action($action_id, $payload) {
    $type = 'set_h1_fallback';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = (bool) get_option(self::H1_FALLBACK_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether pages without a main heading should get one. Nothing was changed.', ['h1Fallback' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled) {
      update_option(self::H1_FALLBACK_OPTION, 1, true);
    } else {
      delete_option(self::H1_FALLBACK_OPTION);
    }
    $message = $enabled
      ? 'Pages without an H1 now carry one with the page title. It is hidden from sight, so the layout does not change.'
      : 'Main headings from the connector are off.';
    return $this->action_result($action_id, $type, 'applied', $message, ['h1Fallback' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  private function apply_heading_fix_action($action_id, $payload) {
    $type = 'set_heading_fix';
    if (!empty($payload['enabled']) && ($gate = $this->without_output_enhancement($action_id, $type))) return $gate;
    $previous = $this->get_heading_fix();
    $rollback = ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => !empty($previous['enabled']), 'css' => isset($previous['css']) ? $previous['css'] : '']];
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether extra H1 headings should be turned into H2s. Nothing was changed.', ['headingFix' => !empty($previous['enabled'])]);
    }
    if (!$payload['enabled']) {
      delete_option(self::HEADING_FIX_OPTION);
      return $this->action_result($action_id, $type, 'applied', 'Headings are shown as written again.', ['headingFix' => false], $rollback);
    }
    $css = $this->clean_heading_css(isset($payload['css']) ? $payload['css'] : '');
    update_option(self::HEADING_FIX_OPTION, ['enabled' => true, 'css' => $css], true);
    $message = 'Each page now keeps its first H1; later H1 headings are shown as H2s' . ($css !== '' ? " with the theme's H1 styles." : '. They may look smaller: undo if the layout changed.');
    return $this->action_result($action_id, $type, 'applied', $message, ['headingFix' => true, 'headingCss' => $css !== ''], $rollback);
  }

  // ---------- 1.12 GEO fixes: llms.txt, AI crawler rules, schema gaps, SEO meta ----------

  /** AI crawlers whose robots.txt rules the connector may set (same list the SaaS measures). */
  const AI_CRAWLERS = [
    'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'Claude-SearchBot', 'Claude-User', 'ClaudeBot',
    'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'CCBot',
    'Meta-ExternalAgent', 'Bytespider',
  ];
  const LLMS_TXT_OPTION = 'getsafe360_llms_txt';
  const AI_CRAWLER_OPTION = 'getsafe360_ai_crawler_rules';
  const SCHEMA_OPTION = 'getsafe360_schema';
  const META_TITLE_KEY = '_getsafe360_seo_title';
  const META_DESCRIPTION_KEY = '_getsafe360_seo_description';
  const LLMS_TXT_MAX_BYTES = 65536;

  /** The SEO plugin that owns titles, descriptions and site schema, if any. */
  private function seo_plugin() {
    if (defined('WPSEO_VERSION')) return 'yoast';
    if (defined('RANK_MATH_VERSION') || class_exists('RankMath')) return 'rank-math';
    if (defined('AIOSEO_VERSION')) return 'aioseo';
    if (defined('SEOPRESS_VERSION')) return 'seopress';
    return null;
  }

  /** llms.txt and robots.txt live at the domain root: only a root install can serve them. */
  private function serves_domain_root() {
    $path = wp_parse_url(home_url('/'), PHP_URL_PATH);
    return $path === null || $path === '/';
  }

  /** Serves the stored llms.txt (a real file on disk wins: the web server answers before WordPress). */
  public function serve_llms_txt() {
    if (!isset($_SERVER['REQUEST_URI'])) return;
    $path = wp_parse_url(esc_url_raw(wp_unslash($_SERVER['REQUEST_URI'])), PHP_URL_PATH);
    if ($path !== '/llms.txt' || !$this->serves_domain_root()) return;
    $content = get_option(self::LLMS_TXT_OPTION, '');
    if (!is_string($content) || $content === '') return;
    $content = $this->llms_txt_with_latest($content);
    status_header(200);
    header('Content-Type: text/plain; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
    // Plain text with nosniff: nothing in it is interpreted as markup.
    echo $content; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- served as text/plain.
    exit;
  }

  /**
   * The stored llms.txt plus a "Latest" list of the newest published posts and pages that it does not link yet, made
   * when the file is served so it never goes stale. The stored text is never changed.
   */
  public function llms_txt_with_latest($content) {
    if (!is_string($content) || $content === '' || preg_match('/^##\s+Latest\s*$/mi', $content)) return $content;
    $stamp = (string) get_lastpostmodified('gmt');
    $key = md5($stamp . '|' . $content);
    $cached = get_transient('getsafe360_llms_latest');
    $block = is_array($cached) && isset($cached['k'], $cached['b']) && $cached['k'] === $key && is_string($cached['b']) ? $cached['b'] : null;
    if ($block === null) {
      $lines = [];
      $posts = get_posts(['post_type' => ['post', 'page'], 'post_status' => 'publish', 'has_password' => false, 'numberposts' => 20, 'orderby' => 'date', 'order' => 'DESC']);
      foreach ($posts as $post) {
        $url = get_permalink($post);
        if (!$url || strpos($content, $url) !== false || (int) $post->ID === (int) get_option('page_on_front')) continue;
        $title = trim(preg_replace('/[\[\]\s]+/u', ' ', wp_strip_all_tags(get_the_title($post))));
        if ($title === '') continue;
        $excerpt = $post->post_excerpt !== '' ? trim(preg_replace('/\s+/u', ' ', wp_strip_all_tags($post->post_excerpt))) : '';
        if (mb_strlen($excerpt) > 160) $excerpt = rtrim(mb_substr($excerpt, 0, 157)) . '…';
        $lines[] = sprintf('- [%s](%s)%s', $title, $url, $excerpt !== '' ? ': ' . $excerpt : '');
        if (count($lines) >= 10) break;
      }
      $block = $lines ? "\n## Latest\n\n" . implode("\n", $lines) . "\n" : '';
      set_transient('getsafe360_llms_latest', ['k' => $key, 'b' => $block], 12 * HOUR_IN_SECONDS);
    }
    return $block === '' ? $content : rtrim($content) . "\n" . $block;
  }

  /** Markdown text safe to store: valid UTF-8, no control characters but tabs and newlines. */
  private function clean_llms_txt($text) {
    if (!is_string($text)) return '';
    $text = wp_check_invalid_utf8(str_replace(["\r\n", "\r"], "\n", $text), true);
    $text = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $text);
    return trim($text) . "\n";
  }

  private function apply_llms_txt_action($action_id, $payload) {
    $type = 'set_llms_txt';
    $previous = get_option(self::LLMS_TXT_OPTION, '');
    $previous = is_string($previous) && $previous !== '' ? $previous : null;
    $state = function ($content) { return ['llmsTxt' => $content !== null]; };

    if (!array_key_exists('content', $payload)) {
      return $this->action_result($action_id, $type, 'failed', 'No llms.txt content given. Nothing was changed.', $state($previous));
    }
    if ($payload['content'] === null) {
      delete_option(self::LLMS_TXT_OPTION);
      return $this->action_result($action_id, $type, 'applied', 'llms.txt removed.', $state(null),
        ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['content' => $previous]]);
    }
    if (!$this->serves_domain_root()) {
      return $this->action_result($action_id, $type, 'failed', 'WordPress runs in a subfolder, so it cannot answer at /llms.txt. Nothing was changed.', $state($previous));
    }
    if (file_exists(ABSPATH . 'llms.txt')) {
      return $this->action_result($action_id, $type, 'failed', 'An llms.txt file already exists on the server and takes precedence. Nothing was changed.', $state($previous));
    }
    $content = $this->clean_llms_txt($payload['content']);
    if (strpos($content, '# ') !== 0 || strlen($content) > self::LLMS_TXT_MAX_BYTES) {
      return $this->action_result($action_id, $type, 'failed', 'llms.txt must start with a "# " title and stay under 64 KB. Nothing was changed.', $state($previous));
    }
    update_option(self::LLMS_TXT_OPTION, $content, false);
    return $this->action_result($action_id, $type, 'applied', 'llms.txt is now served at /llms.txt.', $state($content),
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['content' => $previous]]);
  }

  /** The stored per-crawler rules: agent => 'allow' | 'block'. */
  private function get_ai_crawler_rules() {
    $rules = get_option(self::AI_CRAWLER_OPTION, []);
    return is_array($rules) ? array_intersect_key($rules, array_flip(self::AI_CRAWLERS)) : [];
  }

  /** robots.txt as WordPress and other plugins write it, without the connector's rules. */
  private function robots_without_ours() {
    remove_filter('robots_txt', [$this, 'filter_robots_txt'], 99);
    // The same start do_robots() gives other filters.
    $public = (bool) get_option('blog_public');
    $output = "User-agent: *\n"
      . 'Disallow: ' . wp_parse_url(admin_url(), PHP_URL_PATH) . "\n"
      . 'Allow: ' . wp_parse_url(admin_url('admin-ajax.php'), PHP_URL_PATH) . "\n";
    // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WordPress core's own robots.txt filter.
    $output = (string) apply_filters('robots_txt', $output, $public);
    add_filter('robots_txt', [$this, 'filter_robots_txt'], 99, 2);
    return $output;
  }

  /** Agents (lower-case) that already have their own group in a robots.txt text. */
  private function robots_agents($robots) {
    preg_match_all('/^\s*user-agent\s*:\s*(\S+)/mi', $robots, $m);
    return array_map('strtolower', $m[1]);
  }

  /** The `*` group's path rules, minus a blanket block, so an allowed AI crawler keeps the site's private paths. */
  private function wildcard_path_rules($robots) {
    $rules = [];
    $agents = [];       // agents of the current group
    $in_rules = false;  // a rule line ends the run of user-agent lines that opens a group
    foreach (preg_split('/\r?\n/', $robots) as $line) {
      $line = trim(preg_replace('/#.*/', '', $line));
      if ($line === '') continue;
      if (preg_match('/^user-agent\s*:\s*(\S+)/i', $line, $m)) {
        if ($in_rules) {
          $agents = [];
          $in_rules = false;
        }
        $agents[] = $m[1];
        continue;
      }
      if (preg_match('/^(allow|disallow)\s*:\s*(\S*)/i', $line, $m)) {
        $in_rules = true;
        if (!in_array('*', $agents, true)) continue;
        $path = $m[2];
        if (strtolower($m[1]) === 'disallow' && ($path === '/' || $path === '')) continue;
        $rules[] = ucfirst(strtolower($m[1])) . ': ' . $path;
      }
    }
    return array_values(array_unique($rules));
  }

  /** The address of WordPress's own sitemap index. */
  private function core_sitemap_url() {
    if (function_exists('wp_sitemaps_get_server')) {
      $server = wp_sitemaps_get_server();
      if ($server && isset($server->index) && method_exists($server->index, 'get_index_url')) {
        $url = $server->index->get_index_url();
        if ($url) return $url;
      }
    }
    return home_url('/wp-sitemap.xml');
  }

  /** With the sitemap switch on, WordPress's sitemap stays enabled (another plugin or theme may have turned it off). */
  public function filter_sitemaps_enabled($enabled) {
    if (!get_option(self::SITEMAP_OPTION) || $this->seo_plugin()) return $enabled;
    return (bool) get_option('blog_public');
  }

  /** Names the sitemap in robots.txt when nothing else did. */
  private function with_sitemap_line($output) {
    if (!get_option(self::SITEMAP_OPTION) || $this->seo_plugin()) return $output;
    if (preg_match('/^\s*sitemap\s*:/mi', $output)) return $output;
    return rtrim($output) . "\n\n# GetSafe 360 AI: sitemap\nSitemap: " . esc_url_raw($this->core_sitemap_url()) . "\n";
  }

  private function apply_sitemap_action($action_id, $payload) {
    $type = 'set_sitemap';
    $previous = (bool) get_option(self::SITEMAP_OPTION);
    $state = function ($on) { return ['sitemap' => $on, 'sitemapUrl' => $on ? $this->core_sitemap_url() : null]; };
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether the sitemap should be kept on. Nothing was changed.', $state($previous));
    }
    $enabled = $payload['enabled'];
    if ($enabled) {
      if ($this->seo_plugin()) {
        return $this->action_result($action_id, $type, 'failed', 'An SEO plugin manages the sitemap on this site. Change it there. Nothing was changed.', $state($previous));
      }
      if (!get_option('blog_public')) {
        return $this->action_result($action_id, $type, 'failed', '"Discourage search engines" is on in Settings > Reading, so WordPress publishes no sitemap. Nothing was changed.', $state($previous));
      }
      update_option(self::SITEMAP_OPTION, 1, true);
    } else {
      delete_option(self::SITEMAP_OPTION);
    }
    $message = $enabled
      ? 'The sitemap is kept on and named in robots.txt.'
      : 'The sitemap switch from the connector is off.';
    if ($enabled && file_exists(ABSPATH . 'robots.txt')) {
      $message .= ' A robots.txt file exists on the server, so add the line "Sitemap: ' . $this->core_sitemap_url() . '" to it yourself.';
    }
    return $this->action_result($action_id, $type, 'applied', $message, $state($enabled),
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /** The IndexNow key while the feature is on, else null. */
  private function indexnow_key() {
    $state = get_option(self::INDEXNOW_OPTION);
    return is_array($state) && !empty($state['key']) && preg_match('/^[A-Za-z0-9]{16,64}$/', $state['key']) ? $state['key'] : null;
  }

  /** Where the key file lives: the site address plus the key, so search engines can check we own the site. */
  private function indexnow_key_location($key) {
    return home_url('/' . $key . '.txt');
  }

  /** The key file's text for this request path, or null when the path is not the key file. */
  public function indexnow_key_response($path) {
    $key = $this->indexnow_key();
    if ($key === null || !is_string($path)) return null;
    $base = wp_parse_url(home_url('/'), PHP_URL_PATH);
    $base = is_string($base) ? $base : '/';
    return $path === $base . $key . '.txt' ? $key : null;
  }

  /** Answers /<key>.txt with the key, the way IndexNow asks (a real file on disk would win at the web server). */
  public function serve_indexnow_key() {
    if (!isset($_SERVER['REQUEST_URI'])) return;
    $path = wp_parse_url(esc_url_raw(wp_unslash($_SERVER['REQUEST_URI'])), PHP_URL_PATH);
    $text = $this->indexnow_key_response($path);
    if ($text === null) return;
    status_header(200);
    header('Content-Type: text/plain; charset=utf-8');
    header('X-Robots-Tag: noindex');
    echo esc_html($text);
    if (apply_filters('getsafe360_exit_after_indexnow_key', true)) exit;
  }

  /** Only a live site announces changes: not local, development or staging copies. */
  private function indexnow_environment_ok() {
    return (bool) apply_filters('getsafe360_indexnow_environment_ok', wp_get_environment_type() === 'production');
  }

  /** transition_post_status: a post that is published or updated is queued, and sent once when the request ends. */
  public function queue_indexnow($new_status, $old_status, $post) {
    if ($new_status !== 'publish' || !($post instanceof WP_Post) || $this->indexnow_key() === null) return;
    if (wp_is_post_revision($post) || wp_is_post_autosave($post) || !empty($post->post_password) || $post->post_type === 'attachment' || !is_post_type_viewable($post->post_type)) return;
    $url = get_permalink($post);
    if (is_string($url) && $url !== '') $this->indexnow_queue[$url] = true;
  }

  /** shutdown: one non-blocking request for everything changed during this request. */
  public function send_indexnow() {
    if (!$this->indexnow_queue) return;
    $key = $this->indexnow_key();
    $queue = array_keys($this->indexnow_queue);
    $this->indexnow_queue = [];
    if ($key === null || !get_option('blog_public') || !$this->indexnow_environment_ok()) return;
    $host = wp_parse_url(home_url('/'), PHP_URL_HOST);
    if (!is_string($host) || $host === '' || filter_var($host, FILTER_VALIDATE_IP) || $host === 'localhost') return;
    $urls = [];
    foreach ($queue as $url) {
      if (wp_parse_url($url, PHP_URL_HOST) === $host) $urls[] = $url;
    }
    $urls = array_slice($urls, 0, self::INDEXNOW_MAX_URLS);
    if (!$urls) return;
    wp_remote_post(self::INDEXNOW_ENDPOINT, [
      'timeout'  => 5,
      'blocking' => false,
      'headers'  => ['Content-Type' => 'application/json; charset=utf-8'],
      'body'     => wp_json_encode(['host' => $host, 'key' => $key, 'keyLocation' => $this->indexnow_key_location($key), 'urlList' => $urls]),
    ]);
    $state = get_option(self::INDEXNOW_OPTION);
    $state = is_array($state) ? $state : [];
    $state['sent'] = (int) ($state['sent'] ?? 0) + count($urls);
    $state['last'] = time();
    update_option(self::INDEXNOW_OPTION, $state, false);
  }

  /** What the connector reports about IndexNow. */
  private function indexnow_summary() {
    $state = get_option(self::INDEXNOW_OPTION);
    $on = $this->indexnow_key() !== null;
    return [
      'on'          => $on,
      'sent'        => $on ? (int) ($state['sent'] ?? 0) : 0,
      'last'        => $on && !empty($state['last']) ? (int) $state['last'] : null,
      'environment' => $this->indexnow_environment_ok(),
    ];
  }

  private function apply_indexnow_action($action_id, $payload) {
    $type = 'set_indexnow';
    $previous = $this->indexnow_key() !== null;
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether search engines should be told about changed pages. Nothing was changed.', ['indexNow' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled && !get_option('blog_public')) {
      return $this->action_result($action_id, $type, 'failed', '"Discourage search engines" is on in Settings > Reading, so nothing is sent. Nothing was changed.', ['indexNow' => $previous]);
    }
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Search engines are already told about changed pages. Nothing was changed.' : 'IndexNow is already off. Nothing was changed.', ['indexNow' => $enabled]);
    }
    if ($enabled) {
      update_option(self::INDEXNOW_OPTION, ['key' => wp_generate_password(32, false, false), 'sent' => 0, 'last' => 0], false);
      $this->indexnow_queue[home_url('/')] = true;
    } else {
      delete_option(self::INDEXNOW_OPTION);
    }
    $message = $enabled
      ? 'Search engines that support IndexNow (Bing, Yandex and others) are now told when a page is published or updated.' . ($this->indexnow_environment_ok() ? '' : ' This copy of the site is not a live site, so nothing is sent from here.')
      : 'Search engines are no longer told about changes.';
    return $this->action_result($action_id, $type, 'applied', $message, ['indexNow' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /** Adds the crawl-trap rules to the `*` group (or a new one), skipping lines already there. */
  private function with_crawl_trap_rules($output) {
    if (!get_option(self::CRAWL_TRAPS_OPTION)) return $output;
    $missing = [];
    foreach (self::CRAWL_TRAP_RULES as $rule) {
      if (!preg_match('/^\s*' . preg_quote($rule, '/') . '\s*$/mi', $output)) $missing[] = $rule;
    }
    if (!$missing) return $output;
    if (preg_match('/^user-agent\s*:\s*\*\s*$/mi', $output, $m, PREG_OFFSET_CAPTURE)) {
      $at = $m[0][1] + strlen($m[0][0]);
      return substr($output, 0, $at) . "\n" . implode("\n", $missing) . substr($output, $at);
    }
    return rtrim($output) . "\n\nUser-agent: *\n" . implode("\n", $missing) . "\n";
  }

  private function apply_crawl_traps_action($action_id, $payload) {
    $type = 'set_crawl_traps';
    $previous = (bool) get_option(self::CRAWL_TRAPS_OPTION);
    if (!isset($payload['enabled']) || !is_bool($payload['enabled'])) {
      return $this->action_result($action_id, $type, 'failed', 'Say whether crawlers should skip internal search and reply links. Nothing was changed.', ['crawlTraps' => $previous]);
    }
    $enabled = $payload['enabled'];
    if ($enabled) {
      if (file_exists(ABSPATH . 'robots.txt')) {
        return $this->action_result($action_id, $type, 'failed', 'A robots.txt file exists on the server, so WordPress does not write robots.txt. Add the rules to that file instead. Nothing was changed.', ['crawlTraps' => $previous]);
      }
      if (!$this->serves_domain_root()) {
        return $this->action_result($action_id, $type, 'failed', 'WordPress runs in a subfolder, so its robots.txt is not the one crawlers read. Nothing was changed.', ['crawlTraps' => $previous]);
      }
      if (!get_option('blog_public')) {
        return $this->action_result($action_id, $type, 'failed', '"Discourage search engines" is on in Settings > Reading, so robots.txt is left alone. Nothing was changed.', ['crawlTraps' => $previous]);
      }
    }
    if ($previous === $enabled) {
      return $this->action_result($action_id, $type, 'skipped', $enabled ? 'Crawlers already skip internal search and reply links. Nothing was changed.' : 'robots.txt is already as before. Nothing was changed.', ['crawlTraps' => $enabled]);
    }
    if ($enabled) {
      update_option(self::CRAWL_TRAPS_OPTION, 1, true);
    } else {
      delete_option(self::CRAWL_TRAPS_OPTION);
    }
    $message = $enabled ? 'robots.txt now keeps crawlers out of internal search results and reply links, so they spend their visits on your real pages.' : 'robots.txt is back as it was.';
    return $this->action_result($action_id, $type, 'applied', $message, ['crawlTraps' => $enabled],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['enabled' => $previous]]);
  }

  /** Appends the connector's AI crawler groups to the virtual robots.txt. */
  public function filter_robots_txt($output, $public) {
    if (!$public) return $output; // "Discourage search engines" stays absolute (WordPress passes a bool).
    $output = $this->with_sitemap_line($output);
    $output = $this->with_crawl_trap_rules($output);
    $rules = $this->get_ai_crawler_rules();
    if (empty($rules)) return $output;
    $existing = $this->robots_agents($output);
    $path_rules = $this->wildcard_path_rules($output);
    $groups = [];
    foreach ($rules as $agent => $rule) {
      if (in_array(strtolower($agent), $existing, true)) continue; // Never contradict a group someone else wrote.
      $lines = $rule === 'block' ? ['Disallow: /'] : array_merge(['Allow: /'], $path_rules);
      $groups[] = 'User-agent: ' . $agent . "\n" . implode("\n", $lines);
    }
    if (empty($groups)) return $output;
    return rtrim($output) . "\n\n# GetSafe 360 AI: AI crawler rules\n" . implode("\n\n", $groups) . "\n";
  }

  private function apply_ai_crawler_rules_action($action_id, $payload) {
    $type = 'set_ai_crawler_rules';
    $previous = $this->get_ai_crawler_rules();
    $requested = isset($payload['rules']) && is_array($payload['rules']) ? $payload['rules'] : [];
    $state = function ($rules) { return ['aiCrawlerRules' => empty($rules) ? new \stdClass() : $rules]; };

    if (empty($requested)) {
      return $this->action_result($action_id, $type, 'failed', 'No crawler rules given. Nothing was changed.', $state($previous));
    }
    if (file_exists(ABSPATH . 'robots.txt')) {
      return $this->action_result($action_id, $type, 'failed', 'A robots.txt file exists on the server, so WordPress does not write robots.txt. Edit that file instead. Nothing was changed.', $state($previous));
    }
    if (!$this->serves_domain_root()) {
      return $this->action_result($action_id, $type, 'failed', 'WordPress runs in a subfolder, so its robots.txt is not the one crawlers read. Nothing was changed.', $state($previous));
    }
    if (!get_option('blog_public')) {
      return $this->action_result($action_id, $type, 'failed', '"Discourage search engines" is on in Settings > Reading, so no crawler rules are added. Nothing was changed.', $state($previous));
    }

    $others = $this->robots_agents($this->robots_without_ours());
    $next = $previous;
    $restore = [];
    $conflicts = [];
    foreach ($requested as $agent => $rule) {
      if (!in_array($agent, self::AI_CRAWLERS, true) || !in_array($rule, ['allow', 'block', null], true)) {
        return $this->action_result($action_id, $type, 'failed', 'Unsupported crawler or rule: ' . sanitize_text_field((string) $agent) . '. Nothing was changed.', $state($previous));
      }
      if ($rule !== null && in_array(strtolower($agent), $others, true)) {
        $conflicts[] = $agent;
        continue;
      }
      $restore[$agent] = isset($previous[$agent]) ? $previous[$agent] : null;
      if ($rule === null) {
        unset($next[$agent]);
      } else {
        $next[$agent] = $rule;
      }
    }
    if (empty($restore)) {
      return $this->action_result($action_id, $type, 'skipped', 'robots.txt already has its own rules for ' . implode(', ', $conflicts) . '. Nothing was changed.', $state($previous));
    }

    update_option(self::AI_CRAWLER_OPTION, $next, false);
    $message = sprintf('%d AI crawler rule(s) set in robots.txt.', count($restore));
    if (!empty($conflicts)) {
      $message .= ' Left alone, as robots.txt already has rules for them: ' . implode(', ', $conflicts) . '.';
    }
    return $this->action_result($action_id, $type, 'applied', $message, $state($next),
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['rules' => $restore]]);
  }

  /** Stored schema settings: which types to add and the organisation's profiles. */
  private function get_schema_settings() {
    $settings = get_option(self::SCHEMA_OPTION, []);
    return is_array($settings) ? $settings : [];
  }

  /** The Organization and WebSite JSON-LD graph for the home page, from WordPress's own settings. */
  private function schema_graph($settings) {
    $home = home_url('/');
    $graph = [];
    $types = isset($settings['types']) && is_array($settings['types']) ? $settings['types'] : [];
    if (in_array('Organization', $types, true)) {
      $org = ['@type' => 'Organization', '@id' => $home . '#organization', 'name' => get_bloginfo('name'), 'url' => $home];
      $logo_id = (int) get_theme_mod('custom_logo');
      $logo = $logo_id ? wp_get_attachment_image_url($logo_id, 'full') : get_site_icon_url(512);
      if ($logo) $org['logo'] = $logo;
      if (!empty($settings['sameAs'])) $org['sameAs'] = array_values($settings['sameAs']);
      $graph[] = $org;
    }
    if (in_array('WebSite', $types, true)) {
      $site = ['@type' => 'WebSite', '@id' => $home . '#website', 'name' => get_bloginfo('name'), 'url' => $home];
      $tagline = get_bloginfo('description');
      if ($tagline) $site['description'] = $tagline;
      if (in_array('Organization', $types, true)) $site['publisher'] = ['@id' => $home . '#organization'];
      $site['potentialAction'] = [
        '@type' => 'SearchAction',
        'target' => ['@type' => 'EntryPoint', 'urlTemplate' => home_url('/?s={search_term_string}')],
        'query-input' => 'required name=search_term_string',
      ];
      $graph[] = $site;
    }
    return $graph;
  }

  /** Home-page schema, only while no SEO plugin writes its own (it would be a duplicate). */
  public function output_schema() {
    if (!is_front_page() || $this->seo_plugin() !== null) return;
    $graph = $this->schema_graph($this->get_schema_settings());
    if (empty($graph)) return;
    wp_print_inline_script_tag(
      wp_json_encode(['@context' => 'https://schema.org', '@graph' => $graph], JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
      ['type' => 'application/ld+json']
    );
  }

  private function apply_schema_action($action_id, $payload) {
    $type = 'set_schema';
    $previous = $this->get_schema_settings();
    $state = function ($settings) { return ['schema' => empty($settings) ? new \stdClass() : $settings]; };
    $rollback = ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => empty($previous) ? ['types' => []] : $previous];

    $types = isset($payload['types']) && is_array($payload['types']) ? array_values(array_unique($payload['types'])) : null;
    if ($types === null || array_diff($types, ['Organization', 'WebSite'])) {
      return $this->action_result($action_id, $type, 'failed', 'Only Organization and WebSite schema can be added. Nothing was changed.', $state($previous));
    }
    if (empty($types)) {
      delete_option(self::SCHEMA_OPTION);
      return $this->action_result($action_id, $type, 'applied', 'Home-page schema removed.', $state([]), $rollback);
    }
    $plugin = $this->seo_plugin();
    if ($plugin !== null) {
      return $this->action_result($action_id, $type, 'skipped', sprintf('%s already writes the site schema; set the organisation there to avoid duplicates. Nothing was changed.', $plugin), $state($previous));
    }
    $same_as = [];
    foreach (isset($payload['sameAs']) && is_array($payload['sameAs']) ? array_slice($payload['sameAs'], 0, 10) : [] as $url) {
      $url = esc_url_raw((string) $url, ['https']);
      if ($url !== '') $same_as[] = $url;
    }
    $next = ['types' => $types, 'sameAs' => $same_as];
    update_option(self::SCHEMA_OPTION, $next, false);
    return $this->action_result($action_id, $type, 'applied', sprintf('%s schema added to the home page.', implode(' and ', $types)), $state($next), $rollback);
  }

  /** Where titles and descriptions are kept: the SEO plugin's own fields, or the connector's. */
  private function meta_keys($plugin) {
    if ($plugin === 'yoast') return ['title' => '_yoast_wpseo_title', 'description' => '_yoast_wpseo_metadesc'];
    if ($plugin === 'rank-math') return ['title' => 'rank_math_title', 'description' => 'rank_math_description'];
    if ($plugin === null) return ['title' => self::META_TITLE_KEY, 'description' => self::META_DESCRIPTION_KEY];
    return null;
  }

  /** The published post or page behind a site path, or 0. */
  private function post_for_path($path) {
    if (!is_string($path) || $path === '' || $path[0] !== '/') return 0;
    if ($path === '/') {
      return get_option('show_on_front') === 'page' ? (int) get_option('page_on_front') : 0;
    }
    $id = url_to_postid(home_url($path));
    if (!$id) {
      // Plain permalinks: url_to_postid only knows ?p= addresses; look the slug path up instead.
      $post = get_page_by_path(trim($path, '/'), OBJECT, ['page', 'post']);
      $id = $post ? $post->ID : 0;
    }
    return $id && get_post_status($id) === 'publish' ? (int) $id : 0;
  }

  private function apply_seo_meta_action($action_id, $payload) {
    $type = 'set_seo_meta';
    $plugin = $this->seo_plugin();
    $keys = $this->meta_keys($plugin);
    if ($keys === null) {
      return $this->action_result($action_id, $type, 'skipped', sprintf('Titles and descriptions are managed by %s, which the connector does not write to yet. Nothing was changed.', $plugin));
    }
    $post_id = isset($payload['postId']) ? absint($payload['postId']) : $this->post_for_path(isset($payload['path']) ? $payload['path'] : '');
    if (!$post_id || !get_post($post_id)) {
      $message = isset($payload['path']) && $payload['path'] === '/'
        ? 'The home page lists the latest posts; set its title and description in the SEO settings. Nothing was changed.'
        : 'No published page found for this address. Nothing was changed.';
      return $this->action_result($action_id, $type, 'failed', $message);
    }

    $limits = ['title' => 120, 'description' => 320];
    // An undo puts back what was there before, which the SEO plugin may have allowed to be longer.
    $restoring = !empty($payload['restore']);
    $values = [];
    foreach ($limits as $field => $max) {
      if (!array_key_exists($field, $payload)) continue;
      if ($payload[$field] === null) {
        $values[$field] = null;
        continue;
      }
      if ($restoring) $max = 2000;
      $value = sanitize_text_field((string) $payload[$field]);
      if ($value === '' || mb_strlen($value) > $max) {
        return $this->action_result($action_id, $type, 'failed', sprintf('The %s must be 1 to %d characters. Nothing was changed.', $field, $max));
      }
      $values[$field] = $value;
    }
    if (empty($values)) {
      return $this->action_result($action_id, $type, 'failed', 'No title or description given. Nothing was changed.');
    }

    $restore = ['postId' => $post_id, 'restore' => true];
    foreach ($values as $field => $value) {
      $old = get_post_meta($post_id, $keys[$field], true);
      $restore[$field] = $old === '' ? null : $old;
      if ($value === null) {
        delete_post_meta($post_id, $keys[$field]);
      } else {
        update_post_meta($post_id, $keys[$field], $value);
      }
    }
    $where = $plugin === 'yoast' ? 'Yoast SEO' : ($plugin === 'rank-math' ? 'Rank Math' : 'the page');
    return $this->action_result($action_id, $type, 'applied', sprintf('Updated %s of "%s" in %s.', implode(' and ', array_keys($values)), get_the_title($post_id), $where),
      ['postId' => $post_id, 'seoPlugin' => $plugin],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => $restore]);
  }

  /** The connector's own title, used only while no SEO plugin is active. */
  public function filter_document_title($title) {
    if ($this->seo_plugin() !== null || !is_singular()) return $title;
    $own = get_post_meta(get_queried_object_id(), self::META_TITLE_KEY, true);
    return is_string($own) && $own !== '' ? $own : $title;
  }

  /** The connector's own meta description, used only while no SEO plugin is active. */
  public function output_meta_description() {
    if ($this->seo_plugin() !== null || !is_singular()) return;
    $own = get_post_meta(get_queried_object_id(), self::META_DESCRIPTION_KEY, true);
    if (is_string($own) && $own !== '') {
      echo '<meta name="description" content="' . esc_attr($own) . "\">\n";
    }
  }

  /** Name, tagline and logo the dashboard puts on the share card. Public site data only. */
  private function brand_for_share_card() {
    $logo = (int) get_theme_mod('custom_logo');
    $logo_url = $logo ? wp_get_attachment_image_url($logo, 'medium') : '';
    $mime = $logo ? get_post_mime_type($logo) : '';
    return [
      'name'    => wp_strip_all_tags(get_bloginfo('name')),
      'tagline' => wp_strip_all_tags(get_bloginfo('description')),
      // Only raster logos: the card is drawn from PNG, JPEG, GIF or WebP.
      'logo'    => ($logo_url && in_array($mime, ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], true)) ? $logo_url : null,
    ];
  }

  /** What the SaaS needs to choose GEO fixes that fit this site. */
  private function seo_environment() {
    return [
      'seoPlugin'      => $this->seo_plugin(),
      'rootInstall'    => $this->serves_domain_root(),
      'robotsFile'     => file_exists(ABSPATH . 'robots.txt'),
      'llmsFile'       => file_exists(ABSPATH . 'llms.txt'),
      'searchVisible'  => (bool) get_option('blog_public'),
      // 1.26: whether every Media Library file has its own page (null before WordPress 6.4), and how many files there are.
      'attachmentPages' => $this->attachment_pages_supported() ? (get_option('wp_attachment_pages_enabled') === '1' || get_option('wp_attachment_pages_enabled') === 1) : null,
      'mediaCount'     => (int) array_sum(array_map('intval', (array) wp_count_attachments())),
      'archiveNoindex' => (bool) get_option(self::ARCHIVE_NOINDEX_OPTION),
      'conditionalGet' => (bool) get_option(self::CONDITIONAL_GET_OPTION),
      'metaFallback'   => (bool) get_option(self::META_FALLBACK_OPTION),
      'titleFallback'  => (bool) get_option(self::TITLE_FALLBACK_OPTION),
      'viewport'       => (bool) get_option(self::VIEWPORT_OPTION),
      'hreflangDefault' => (bool) get_option(self::HREFLANG_DEFAULT_OPTION),
      'favicon'        => (bool) get_option(self::FAVICON_OPTION),
      'crawlTraps'     => (bool) get_option(self::CRAWL_TRAPS_OPTION),
      'indexNow'       => $this->indexnow_summary(),
      'thinTermNoindex' => (bool) get_option(self::THIN_TERMS_OPTION),
      'thinTerms'      => $this->thin_terms_summary(),
      'pageCards'      => ['count' => $this->page_card_count(), 'candidates' => $this->page_card_candidates()],
      'postCount'      => (int) (wp_count_posts()->publish ?? 0),
      'singleAuthor'   => $this->single_author_site(),
      'staticHomePage' => get_option('show_on_front') === 'page' && (int) get_option('page_on_front') > 0,
      'llmsTxt'        => get_option(self::LLMS_TXT_OPTION, '') !== '',
      'aiCrawlerRules' => empty($this->get_ai_crawler_rules()) ? new \stdClass() : $this->get_ai_crawler_rules(),
      'schemaTypes'    => isset($this->get_schema_settings()['types']) ? $this->get_schema_settings()['types'] : [],
      'schemaSameAs'   => isset($this->get_schema_settings()['sameAs']) ? array_values($this->get_schema_settings()['sameAs']) : [],
      'socialTags'     => (bool) get_option(self::SOCIAL_TAGS_OPTION),
      'socialImage'    => (bool) $this->social_image(),
      // 1.15: whether a designed share card is installed, and what the dashboard needs to design one.
      'shareImage'     => $this->share_image_url() !== null,
      'pageSchema'     => (bool) get_option(self::PAGE_SCHEMA_OPTION),
      'canonical'      => (bool) get_option(self::CANONICAL_OPTION),
      'sitemap'        => (bool) get_option(self::SITEMAP_OPTION),
      'articleSignals' => (bool) get_option(self::ARTICLE_SIGNALS_OPTION),
      'h1Fallback'     => (bool) get_option(self::H1_FALLBACK_OPTION),
      'schemaRepair'   => (bool) get_option(self::SCHEMA_REPAIR_OPTION),
      'pageLanguage'   => (bool) get_option(self::PAGE_LANGUAGE_OPTION),
      'woocommerce'    => function_exists('wc_get_product'),
      'brand'          => $this->brand_for_share_card(),
      'headingFix'     => !empty($this->get_heading_fix()['enabled']),
    ];
  }

  public function routes() {
    // Ping endpoint - check if plugin is installed
    register_rest_route('getsafe360/v1', '/ping', [
      'methods' => 'GET',
      'callback' => function() {
        return [
          'pong' => true,
          'version' => self::VERSION,
          'site' => get_site_url()
        ];
      },
      'permission_callback' => '__return_true'
    ]);

    // Status endpoint - get WordPress and plugin info (requires auth)
    register_rest_route('getsafe360/v1', '/status', [
      'methods' => 'GET',
      'callback' => [$this, 'route_status'],
      'permission_callback' => [$this, 'auth_api_key']
    ]);

    // Push endpoint - receive data from SaaS platform
    register_rest_route('getsafe360/v1', '/push', [
      'methods' => 'POST',
      'callback' => [$this, 'route_push'],
      'permission_callback' => [$this, 'auth_api_key']
    ]);

    // Pull endpoint - send data to SaaS platform
    register_rest_route('getsafe360/v1', '/pull', [
      'methods' => 'GET',
      'callback' => [$this, 'route_pull'],
      'permission_callback' => [$this, 'auth_api_key']
    ]);

    // Fixes list endpoint - list all applied fixes
    register_rest_route('getsafe360/v1', '/fixes', [
      'methods' => 'GET',
      'callback' => [$this, 'route_list_fixes'],
      'permission_callback' => [$this, 'auth_api_key']
    ]);

    // Fix delete endpoint - remove a specific fix by ID (rollback support)
    register_rest_route('getsafe360/v1', '/fixes/(?P<id>[a-zA-Z0-9_\-]+)', [
      'methods' => 'DELETE',
      'callback' => [$this, 'route_delete_fix'],
      'permission_callback' => [$this, 'auth_api_key'],
      'args' => [
        'id' => [
          'required'          => true,
          'sanitize_callback' => 'sanitize_text_field',
        ],
      ],
    ]);

    // Capabilities endpoint - report what this plugin version can do
    register_rest_route('getsafe360/v1', '/capabilities', [
      'methods' => 'GET',
      'callback' => [$this, 'route_capabilities'],
      'permission_callback' => [$this, 'auth_api_key']
    ]);

    // Audit endpoint - read-only health and security telemetry (flags and counts only)
    register_rest_route('getsafe360/v1', '/audit', [
      'methods' => 'GET',
      'callback' => [$this, 'route_audit'],
      'permission_callback' => [$this, 'auth_api_key']
    ]);

    // Core integrity (1.9): modified/unexpected core file paths, and one file's changed lines
    register_rest_route('getsafe360/v1', '/core-files', [
      'methods' => 'GET',
      'callback' => [$this, 'route_core_files'],
      'permission_callback' => [$this, 'auth_api_key']
    ]);
    register_rest_route('getsafe360/v1', '/core-files/diff', [
      'methods' => 'GET',
      'callback' => [$this, 'route_core_file_diff'],
      'permission_callback' => [$this, 'auth_api_key'],
      'args' => ['path' => ['required' => true, 'type' => 'string']],
    ]);

    // Actions endpoint - apply allowlisted connector-native mutations
    register_rest_route('getsafe360/v1', '/actions', [
      'methods' => 'POST',
      'callback' => [$this, 'route_actions'],
      'permission_callback' => [$this, 'auth_api_key']
    ]);
  }

  // Updated authentication to use X-API-Key header (matches new WordPress client)
  public function auth_api_key(\WP_REST_Request $req) {
    $opt = get_option(self::OPTION, []);

    // Check for token in site_token field
    if (empty($opt['site_token'])) {
      return false;
    }

    // Get API key from header (X-API-Key)
    $api_key = $req->get_header('X-API-Key');

    // Also support Bearer token for backward compatibility
    if (!$api_key) {
      $auth_header = $req->get_header('authorization');
      if ($auth_header && stripos($auth_header, 'Bearer ') === 0) {
        $api_key = substr($auth_header, 7);
      }
    }

    if (!$api_key) {
      return false;
    }

    // The API key from the SaaS platform is the SHA256 hash of the site_token
    // So we hash our stored token and compare
    $stored_token_hash = hash('sha256', $opt['site_token']);
    return hash_equals($stored_token_hash, $api_key);
  }

  public function route_status(\WP_REST_Request $req) {
    return [
      'connected' => true,
      'version' => get_bloginfo('version'),
      'pluginVersion' => self::VERSION,
      'timestamp' => current_time('mysql'),
      'siteUrl' => get_site_url(),
    ];
  }

  /**
   * Receive elaborated SEO fixes from the GetSafe 360 AI platform and apply them.
   *
   * Each fix has:
   *   id        – UUID of the aiRepairAction row
   *   title     – human-readable issue title
   *   section   – SEO section slug (technical-seo, llms-txt, …)
   *   fixType   – code | config | content | manual
   *   snippet   – ready-to-paste HTML/JSON-LD (present when fixType is code/config)
   *   summary   – one-sentence description
   *   steps     – array of implementation steps
   *
   * For fixType=code/config fixes that have a snippet the plugin injects the
   * snippet into <head> via the getsafe360_seo_injections option (keyed by fix id).
   * Manual and content fixes are stored for review only.
   */
  public function route_push(\WP_REST_Request $req) {
    $payload   = $req->get_json_params();
    $fixes     = isset($payload['fixes']) && is_array($payload['fixes']) ? $payload['fixes'] : [];

    $applied   = [];
    $skipped   = [];

    // Load existing injections so we can merge without wiping earlier fixes
    $injections = get_option('getsafe360_seo_injections', []);
    // Log of all received fixes (for admin review / rollback)
    $fix_log = get_option('getsafe360_fix_log', []);

    foreach ($fixes as $fix) {
      if (!is_array($fix) || empty($fix['id'])) continue;

      $fix_id   = sanitize_text_field($fix['id']);
      $fix_type = isset($fix['fixType']) ? sanitize_text_field($fix['fixType']) : 'manual';
      $snippet  = isset($fix['snippet']) ? $fix['snippet'] : '';

      // Record every received fix for review
      $fix_log[$fix_id] = [
        'title'    => isset($fix['title'])   ? sanitize_text_field($fix['title'])   : '',
        'section'  => isset($fix['section']) ? sanitize_text_field($fix['section']) : '',
        'fixType'  => $fix_type,
        'summary'  => isset($fix['summary']) ? sanitize_text_field($fix['summary']) : '',
        'appliedAt'=> current_time('mysql'),
        'status'   => 'skipped',
      ];

      if (($fix_type === 'code' || $fix_type === 'config') && !empty($snippet)) {
        // Defense-in-depth: reject non-head content that must never appear in <head>.
        // The SaaS layer should already filter these out, but verify here as well.
        $is_robots_directive = (strpos($snippet, 'User-agent:') !== false && (strpos($snippet, 'Allow:') !== false || strpos($snippet, 'Disallow:') !== false));
        $is_htaccess         = (strpos($snippet, 'ServerTokens') !== false || strpos($snippet, 'Order Deny') !== false || strpos($snippet, 'Header unset') !== false || strpos($snippet, '<Files') !== false);
        $is_llms_txt         = (substr(ltrim($snippet), 0, 1) === '#' && (strpos($snippet, 'Canonical') !== false || strpos($snippet, 'Attribution') !== false || strpos($snippet, 'User-agent') !== false));

        if ($is_robots_directive || $is_htaccess || $is_llms_txt) {
          $fix_log[$fix_id]['status']      = 'skipped';
          $fix_log[$fix_id]['skip_reason'] = 'non-head content blocked by connector';
          $skipped[] = $fix_id;
        } else {
          // Only <meta>, <link> and valid JSON-LD survive; everything else is dropped.
          $safe_snippet = $this->sanitize_head_snippet($snippet);

          // After sanitisation, a non-empty result means we have valid head content.
          if (!empty(trim($safe_snippet))) {
            $injections[$fix_id]  = $safe_snippet;
            $fix_log[$fix_id]['status'] = 'applied';
            $applied[] = $fix_id;
          } else {
            $skipped[] = $fix_id;
          }
        }
      } else {
        $skipped[] = $fix_id;
      }
    }

    update_option('getsafe360_seo_injections', $injections);
    update_option('getsafe360_fix_log', $fix_log);

    return [
      'success'    => true,
      'applied'    => count($applied),
      'skipped'    => count($skipped),
      'appliedIds' => $applied,
    ];
  }

  /**
   * Output all stored SEO injections inside <head>.
   * Hooked to wp_head with priority 5 so they appear early.
   */
  public function output_seo_injections() {
    $injections = get_option('getsafe360_seo_injections', []);
    if (empty($injections) || !is_array($injections)) return;

    echo "\n<!-- GetSafe360 SEO fixes -->\n";
    foreach ($injections as $id => $snippet) {
      echo '<!-- fix:' . esc_html(str_replace('--', '', (string) $id)) . " -->\n";
      // Sanitised again on output, so nothing stored earlier can reach the page unchecked.
      echo wp_kses($this->sanitize_head_snippet((string) $snippet), self::HEAD_HTML + ['script' => ['type' => []]]) . "\n";
    }
    echo "<!-- /GetSafe360 SEO fixes -->\n";
  }

  /**
   * Head markup an SEO fix may add: <meta> and <link> tags from an allowlist,
   * and JSON-LD blocks whose content is valid JSON, re-encoded so it cannot
   * close the script element. Anything else, including text, is dropped.
   */
  private function sanitize_head_snippet($snippet) {
    $out = [];
    if (preg_match_all('/<(?:meta|link)\b[^>]*>/i', $snippet, $tags)) {
      foreach ($tags[0] as $tag) {
        $clean = trim(wp_kses($tag, self::HEAD_HTML));
        if ($clean !== '') {
          $out[] = $clean;
        }
      }
    }
    if (preg_match_all('/<script\b[^>]*\btype\s*=\s*["\']application\/ld\+json["\'][^>]*>(.*?)<\/script>/is', $snippet, $blocks)) {
      foreach ($blocks[1] as $json) {
        $data = json_decode(trim($json), true);
        if (is_array($data)) {
          $out[] = '<script type="application/ld+json">'
            . wp_json_encode($data, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
            . '</script>';
        }
      }
    }
    return implode("\n", $out);
  }

  public function route_pull(\WP_REST_Request $req) {
    // Send site data to SaaS platform
    return [
      'success' => true,
      'wpVersion' => get_bloginfo('version'),
      'pluginVersion' => self::VERSION,
      'plugins' => get_option('active_plugins', []),
      'theme' => wp_get_theme()->get('Name'),
      'phpVersion' => PHP_VERSION,
      'mysqlVersion' => $GLOBALS['wpdb']->db_version(),
      'siteUrl' => get_site_url(),
      'timestamp' => current_time('mysql'),
      'protections' => $this->get_action_state(),
      'securityHeaders' => $this->get_security_headers(),
      'seo' => $this->seo_environment(),
      // Security changes proposed but not yet approved in wp-admin.
      'pendingApproval' => array_map(function ($id, $item) {
        return ['id' => $id, 'type' => $item['type'], 'receivedAt' => gmdate('c', (int) $item['receivedAt']), 'runId' => $item['runId'] ?? null];
      }, array_keys($this->get_pending_actions()), array_values($this->get_pending_actions())),
      'undoneChanges' => array_values($this->get_undone_changes()),
    ];
  }

  // ---------- actions: remote content fixes, owner-approved protections ----------

  /** Actions GetSafe 360 AI may apply remotely: content, SEO output and data cleanup only. */
  const REMOTE_HANDLERS = [
    'cleanup_database'     => 'apply_cleanup_action',
    'set_llms_txt'         => 'apply_llms_txt_action',
    'set_ai_crawler_rules' => 'apply_ai_crawler_rules_action',
    'set_schema'           => 'apply_schema_action',
    'set_seo_meta'         => 'apply_seo_meta_action',
    'set_social_tags'      => 'apply_social_tags_action',
    'set_canonical'        => 'apply_canonical_action',
    'set_sitemap'          => 'apply_sitemap_action',
    'set_h1_fallback'      => 'apply_h1_fallback_action',
    'set_schema_repair'    => 'apply_schema_repair_action',
    'set_page_language'    => 'apply_page_language_action',
    'set_archive_noindex'  => 'apply_archive_noindex_action',
    'set_conditional_get'  => 'apply_conditional_get_action',
    'set_meta_fallback'    => 'apply_meta_fallback_action',
    'set_title_fallback'   => 'apply_title_fallback_action',
    'set_viewport'         => 'apply_viewport_action',
    'set_hreflang_default' => 'apply_hreflang_default_action',
    'set_favicon'          => 'apply_favicon_action',
    'set_crawl_traps'      => 'apply_crawl_traps_action',
    'set_indexnow'         => 'apply_indexnow_action',
    'set_thin_term_noindex' => 'apply_thin_term_noindex_action',
    'set_page_social_images' => 'apply_page_social_images_action',
    'set_article_signals'  => 'apply_article_signals_action',
    'set_page_schema'      => 'apply_page_schema_action',
    'set_page_jsonld'      => 'apply_page_jsonld_action',
    'set_image_alt'        => 'apply_image_alt_action',
    'set_redirect'         => 'apply_redirect_action',
    'set_search_visibility' => 'apply_search_visibility_action',
    'set_attachment_pages' => 'apply_attachment_pages_action',
    'set_heading_fix'      => 'apply_heading_fix_action',
  ];

  /**
   * Security settings. GetSafe 360 AI can only propose these; they are applied
   * when an administrator approves them on the plugin page in wp-admin.
   */
  const APPROVAL_HANDLERS = [
    'set_security_headers'     => 'apply_security_headers_action',
    'set_config_permissions'   => 'apply_config_permissions_action',
    'set_default_role'         => 'apply_default_role_action',
    'update_connector_setting' => 'apply_connector_setting_action',
    'set_plugin_auto_updates'  => 'apply_plugin_auto_updates_action',
    'delete_plugins'           => 'apply_delete_plugins_action',
    'delete_themes'            => 'apply_delete_themes_action',
  ];

  const PENDING_OPTION = 'getsafe360_pending_actions';
  const CHANGES_OPTION = 'getsafe360_local_changes';
  const UNDONE_CHANGES_OPTION = 'getsafe360_undone_changes';
  const PENDING_MAX = 30;
  const CHANGES_MAX = 20;
  const UNDONE_CHANGES_MAX = 100;

  /**
   * POST /wp-json/getsafe360/v1/actions
   * Content and SEO actions are applied. Security settings are queued for the
   * site administrator, who approves or dismisses them in wp-admin; the result
   * is then status "skipped" with pendingApproval: true.
   */
  public function route_actions(\WP_REST_Request $req) {
    $payload = $req->get_json_params();
    $actions = isset($payload['actions']) && is_array($payload['actions']) ? $payload['actions'] : [];
    $results = [];

    foreach ($actions as $action) {
      if (!is_array($action) || empty($action['id']) || empty($action['type'])) {
        continue;
      }
      $action_id = sanitize_text_field($action['id']);
      $action_type = sanitize_text_field($action['type']);
      $action_payload = isset($action['payload']) && is_array($action['payload']) ? $action['payload'] : [];

      if (isset(self::REMOTE_HANDLERS[$action_type])) {
        $method = self::REMOTE_HANDLERS[$action_type];
        $results[] = $this->$method($action_id, $action_payload);
        continue;
      }
      if (isset(self::APPROVAL_HANDLERS[$action_type])) {
        $run_id = $action['runId'] ?? null;
        if (!is_string($run_id) || !wp_is_uuid($run_id, 4)) {
          $run_id = null;
        }
        $results[] = $this->auto_apply_enabled()
          ? $this->apply_without_approval($action_id, $action_type, $action_payload, $run_id)
          : $this->queue_for_approval($action_id, $action_type, $action_payload, $run_id);
        continue;
      }
      $results[] = $this->action_result($action_id, $action_type, 'skipped', 'This action is not available in the connector. Make the change in WordPress itself.');
    }

    return [
      'success' => true,
      'results' => $results,
    ];
  }

  /** update_connector_setting: switches one of the connector's own protections on or off. */
  private function apply_connector_setting_action($action_id, $payload) {
    $type = 'update_connector_setting';
    $state = $this->get_action_state();
    $key = isset($payload['key']) ? sanitize_text_field($payload['key']) : '';
    if (!isset(self::SETTING_LABELS[$key])) {
      return $this->action_result($action_id, $type, 'skipped', 'Unsupported connector setting.', $state);
    }
    $enabled = isset($payload['enabled']) ? (bool) $payload['enabled'] : true;
    $previous = !empty($state[$key]);
    $state[$key] = $enabled;
    $this->update_action_state($state);

    return $this->action_result(
      $action_id, $type, 'applied',
      sprintf('%s %s.', self::SETTING_LABELS[$key], $enabled ? 'enabled' : 'disabled'),
      $state,
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['key' => $key, 'enabled' => $previous]]
    );
  }

  private function get_pending_actions() {
    $pending = get_option(self::PENDING_OPTION, []);
    return is_array($pending) ? $pending : [];
  }

  private function get_local_changes() {
    $changes = get_option(self::CHANGES_OPTION, []);
    return is_array($changes) ? $changes : [];
  }

  private function get_undone_changes() {
    $changes = get_option(self::UNDONE_CHANGES_OPTION, []);
    return is_array($changes) ? $changes : [];
  }

  /**
   * Checks a proposed security setting without applying it. Returns an error
   * message, or null when it can be shown to the administrator for approval.
   */
  private function validate_proposal($type, $payload) {
    switch ($type) {
      case 'set_security_headers':
        $headers = isset($payload['headers']) && is_array($payload['headers']) ? $payload['headers'] : [];
        if (empty($headers)) {
          return 'No headers were given.';
        }
        foreach ($headers as $name => $value) {
          if ($value !== null && $this->sanitize_security_header((string) $name, $value) === null) {
            return sprintf('Rejected header: %s.', sanitize_text_field((string) $name));
          }
        }
        return null;
      case 'set_config_permissions':
        $mode = isset($payload['mode']) ? (string) $payload['mode'] : 'tighten';
        return ($mode === 'tighten' || preg_match('/^0?[0-7]{3}$/', $mode)) ? null : 'Unsupported permission mode.';
      case 'set_default_role':
        $role = isset($payload['role']) ? sanitize_key($payload['role']) : '';
        return ($role !== '' && !$this->is_privileged_role($role)) ? null : 'Only an existing role without administrative capabilities can be the default role.';
      case 'update_connector_setting':
        $key = isset($payload['key']) ? sanitize_text_field($payload['key']) : '';
        return isset(self::SETTING_LABELS[$key]) ? null : 'Unsupported connector setting.';
      case 'set_plugin_auto_updates':
        return (isset($payload['enabled']) || isset($payload['restore'])) ? null : 'No auto-update setting was given.';
      case 'delete_plugins':
        return $this->clean_name_list(isset($payload['plugins']) ? $payload['plugins'] : null, true) ? null : 'No plugins were named.';
      case 'delete_themes':
        return $this->clean_name_list(isset($payload['themes']) ? $payload['themes'] : null, false) ? null : 'No themes were named.';
    }
    return 'Unsupported action type.';
  }

  /** Stores a proposed security setting until an administrator approves or dismisses it. */
  private function queue_for_approval($action_id, $type, $payload, $run_id = null) {
    $error = $this->validate_proposal($type, $payload);
    if ($error !== null) {
      return $this->action_result($action_id, $type, 'failed', $error . ' Nothing was changed.');
    }
    $pending = $this->get_pending_actions();
    unset($pending[$action_id]);
    $pending[$action_id] = ['type' => $type, 'payload' => $payload, 'receivedAt' => time(), 'runId' => $run_id];
    // Keep the newest proposals only.
    $pending = array_slice($pending, -self::PENDING_MAX, null, true);
    update_option(self::PENDING_OPTION, $pending, false);

    $result = $this->action_result(
      $action_id, $type, 'skipped',
      'Waiting for approval: an administrator applies this in WordPress, under GetSafe 360 AI.'
    );
    $result['pendingApproval'] = true;
    return $result;
  }

  /** Plain-language description of a proposal, built only from the validated payload. */
  private function describe_proposal($type, $payload) {
    switch ($type) {
      case 'set_security_headers':
        $set = [];
        $removed = [];
        foreach ((array) (isset($payload['headers']) ? $payload['headers'] : []) as $name => $value) {
          if ($value === null) {
            $removed[] = (string) $name;
          } else {
            $set[] = (string) $name . ': ' . trim((string) $value);
          }
        }
        return [
          'title'   => __('Change security headers', 'getsafe-360-ai'),
          'details' => array_merge(
            $set,
            array_map(function ($name) {
              /* translators: %s: HTTP header name. */
              return sprintf(__('Remove %s', 'getsafe-360-ai'), $name);
            }, $removed)
          ),
        ];
      case 'set_config_permissions':
        $mode = isset($payload['mode']) ? (string) $payload['mode'] : 'tighten';
        return [
          'title'   => __('Make wp-config.php private', 'getsafe-360-ai'),
          'details' => [$mode === 'tighten'
            ? __('Remove read access for other accounts on the server.', 'getsafe-360-ai')
            /* translators: %s: octal file permissions such as 0640. */
            : sprintf(__('Set the file permissions to %s.', 'getsafe-360-ai'), $mode)],
        ];
      case 'set_default_role':
        return [
          'title'   => __('Change the role of new accounts', 'getsafe-360-ai'),
          /* translators: %s: a user role such as "subscriber". */
          'details' => [sprintf(__('New accounts get the "%s" role.', 'getsafe-360-ai'), sanitize_key($payload['role']))],
        ];
      case 'update_connector_setting':
        $key = sanitize_text_field($payload['key']);
        $on = !isset($payload['enabled']) || (bool) $payload['enabled'];
        $labels = [
          'disableXmlRpc'        => [__('Block XML-RPC', 'getsafe-360-ai'), __('Allow XML-RPC again', 'getsafe-360-ai')],
          'blockUserEnumeration' => [__('Hide user names from visitors', 'getsafe-360-ai'), __('Stop hiding user names from visitors', 'getsafe-360-ai')],
          'disableFileEditor'    => [__('Lock the theme and plugin file editor', 'getsafe-360-ai'), __('Unlock the theme and plugin file editor', 'getsafe-360-ai')],
        ];
        return ['title' => $labels[$key][$on ? 0 : 1], 'details' => []];
      case 'delete_plugins':
      case 'delete_themes':
        $names = $this->clean_name_list(isset($payload[$type === 'delete_plugins' ? 'plugins' : 'themes']) ? $payload[$type === 'delete_plugins' ? 'plugins' : 'themes'] : null, $type === 'delete_plugins');
        return [
          'title'   => $type === 'delete_plugins'
            ? __('Delete plugins you do not use', 'getsafe-360-ai')
            : __('Delete themes you do not use', 'getsafe-360-ai'),
          'details' => $names ? $names : [],
        ];
      case 'set_plugin_auto_updates':
        return [
          'title'   => isset($payload['restore'])
            ? __('Restore the previous plugin auto-update settings', 'getsafe-360-ai')
            : __('Turn on automatic updates for your plugins', 'getsafe-360-ai'),
          'details' => [],
        ];
    }
    return ['title' => $type, 'details' => []];
  }

  /**
   * Applies or dismisses a queued proposal, or undoes a change made here.
   * Called only from the admin page, after the nonce and capability checks.
   * Returns [notice type, message].
   */
  private function handle_owner_decision($decision, $id) {
    if ($decision === 'undo') {
      $changes = $this->get_local_changes();
      if (!isset($changes[$id]['rollback']['type'], self::APPROVAL_HANDLERS[$changes[$id]['rollback']['type']])) {
        return ['error', __('This change can no longer be undone.', 'getsafe-360-ai')];
      }
      $rollback = $changes[$id]['rollback'];
      $method = self::APPROVAL_HANDLERS[$rollback['type']];
      $result = $this->$method($rollback['id'], isset($rollback['payload']) ? (array) $rollback['payload'] : []);
      if ($result['status'] !== 'applied') {
        return ['error', $result['message']];
      }
      $run_id = $changes[$id]['runId'] ?? null;
      if ($run_id !== null) {
        $undone = $this->get_undone_changes();
        $undone[$run_id] = ['runId' => $run_id, 'undoneAt' => gmdate('c')];
        update_option(self::UNDONE_CHANGES_OPTION, array_slice($undone, -self::UNDONE_CHANGES_MAX, null, true), false);
      }
      unset($changes[$id]);
      update_option(self::CHANGES_OPTION, $changes, false);
      return ['success', __('The change was undone.', 'getsafe-360-ai')];
    }

    $pending = $this->get_pending_actions();
    if (!isset($pending[$id])) {
      return ['error', __('This proposal is no longer waiting for approval.', 'getsafe-360-ai')];
    }
    $item = $pending[$id];
    unset($pending[$id]);
    update_option(self::PENDING_OPTION, $pending, false);
    if ($decision === 'dismiss') {
      return ['info', __('The proposal was dismissed. Nothing was changed.', 'getsafe-360-ai')];
    }

    $method = self::APPROVAL_HANDLERS[$item['type']];
    $result = $this->$method($id, (array) $item['payload']);
    if ($result['status'] !== 'applied') {
      return ['error', $result['message']];
    }
    $this->record_local_change($id, $item['type'], $item['payload'], $result, $item['runId'] ?? null);
    return ['success', __('The change was applied.', 'getsafe-360-ai')];
  }

  /** Remembers an applied security change so the administrator can undo it from this page. */
  private function record_local_change($id, $type, $payload, $result, $run_id) {
    $changes = $this->get_local_changes();
    $description = $this->describe_proposal($type, $payload);
    $changes[$id] = [
      'title'     => $description['title'],
      'appliedAt' => time(),
      'runId'     => $run_id,
      'rollback'  => isset($result['rollback']) && is_array($result['rollback']) ? json_decode(wp_json_encode($result['rollback']), true) : null,
    ];
    $changes = array_slice($changes, -self::CHANGES_MAX, null, true);
    update_option(self::CHANGES_OPTION, $changes, false);
  }

  /** A short list of plain plugin file names (or theme folder names), or [] when anything looks wrong. */
  private function clean_name_list($values, $plugins) {
    if (!is_array($values) || count($values) === 0 || count($values) > 50) {
      return [];
    }
    $clean = [];
    foreach ($values as $value) {
      $ok = is_string($value) && strpos($value, '..') === false
        && preg_match($plugins ? '#^[A-Za-z0-9._/-]+\.php$#' : '#^[A-Za-z0-9._-]+$#', $value);
      if (!$ok) {
        return [];
      }
      $clean[] = $value;
    }
    return array_values(array_unique($clean));
  }

  /** Deleting files needs direct file access; anything that would ask for FTP details is refused. */
  private function can_delete_files() {
    if (!function_exists('get_filesystem_method')) {
      require_once ABSPATH . 'wp-admin/includes/file.php';
    }
    return !defined('DISALLOW_FILE_MODS') || !DISALLOW_FILE_MODS ? get_filesystem_method() === 'direct' : false;
  }

  private function auto_apply_enabled() {
    return (bool) get_option(self::AUTO_APPLY_OPTION, false);
  }

  private function set_auto_apply($on) {
    update_option(self::AUTO_APPLY_OPTION, $on ? 1 : 0, false);
  }

  /**
   * The administrator allowed automatic security fixes: validate and apply the
   * change now. It is logged like an approved one, so it can still be undone here.
   */
  private function apply_without_approval($action_id, $type, $payload, $run_id = null) {
    $error = $this->validate_proposal($type, $payload);
    if ($error !== null) {
      return $this->action_result($action_id, $type, 'failed', $error . ' Nothing was changed.');
    }
    $method = self::APPROVAL_HANDLERS[$type];
    $result = $this->$method($action_id, $payload);
    if ($result['status'] === 'applied') {
      $this->record_local_change($action_id, $type, $payload, $result, $run_id);
    }
    return $result;
  }

  /**
   * delete_plugins: removes plugins that are installed but not active. The list
   * is checked again here; an active plugin, a network-active one and this
   * plugin itself are never deleted. Deleted files cannot be restored.
   */
  private function apply_delete_plugins_action($action_id, $payload) {
    $type = 'delete_plugins';
    if (!$this->can_delete_files()) {
      return $this->action_result($action_id, $type, 'failed', 'WordPress cannot delete files on this site without FTP details, or file changes are switched off. Nothing was changed.');
    }
    if (!function_exists('get_plugins')) {
      require_once ABSPATH . 'wp-admin/includes/plugin.php';
    }
    require_once ABSPATH . 'wp-admin/includes/file.php';
    $requested = $this->clean_name_list(isset($payload['plugins']) ? $payload['plugins'] : null, true);
    $installed = get_plugins();
    $self = plugin_basename(GETSAFE360_PLUGIN_FILE);
    $todo = [];
    $kept = 0;
    foreach ($requested as $file) {
      if (!isset($installed[$file]) || $file === $self || is_plugin_active($file) || (is_multisite() && is_plugin_active_for_network($file))) {
        $kept++;
        continue;
      }
      $todo[] = $file;
    }
    if (empty($todo)) {
      return $this->action_result($action_id, $type, 'skipped', 'None of these plugins can be deleted: they are active, missing or part of GetSafe 360 AI. Nothing was changed.');
    }
    WP_Filesystem();
    $result = delete_plugins($todo); // direct file access was checked above, so no credentials form can be shown
    if (is_wp_error($result) || $result !== true) {
      return $this->action_result($action_id, $type, 'failed', 'WordPress could not delete the plugins. Nothing more was changed.');
    }
    $message = sprintf('%d plugin(s) deleted.', count($todo));
    if ($kept > 0) {
      $message .= sprintf(' %d kept because they are active or not installed.', $kept);
    }
    return $this->action_result($action_id, $type, 'applied', $message, ['deleted' => count($todo)]);
  }

  /**
   * delete_themes: removes themes that are not in use. The active theme and
   * its parent stay, and one default theme is always kept as a fallback.
   */
  private function apply_delete_themes_action($action_id, $payload) {
    $type = 'delete_themes';
    if (!$this->can_delete_files()) {
      return $this->action_result($action_id, $type, 'failed', 'WordPress cannot delete files on this site without FTP details, or file changes are switched off. Nothing was changed.');
    }
    require_once ABSPATH . 'wp-admin/includes/file.php';
    require_once ABSPATH . 'wp-admin/includes/theme.php';
    $requested = $this->clean_name_list(isset($payload['themes']) ? $payload['themes'] : null, false);
    $themes = wp_get_themes();
    $current = wp_get_theme();
    $in_use = [$current->get_stylesheet() => true, $current->get_template() => true];

    // Default themes (Twenty Twenty-Five …): keep the newest one when the site has no other fallback.
    $order = ['twentyten', 'twentyeleven', 'twentytwelve', 'twentythirteen', 'twentyfourteen', 'twentyfifteen', 'twentysixteen', 'twentyseventeen', 'twentynineteen', 'twentytwenty', 'twentytwentyone', 'twentytwentytwo', 'twentytwentythree', 'twentytwentyfour', 'twentytwentyfive', 'twentytwentysix'];
    $defaults = array_values(array_filter(array_keys($themes), function ($slug) { return preg_match('/^twenty/', $slug) === 1; }));
    usort($defaults, function ($a, $b) use ($order) { return array_search($b, $order, true) <=> array_search($a, $order, true); });
    $keep_default = null;
    $uses_default = false;
    foreach (array_keys($in_use) as $slug) {
      if (preg_match('/^twenty/', $slug)) {
        $uses_default = true;
      }
    }
    if (!$uses_default && !empty($defaults)) {
      $keep_default = $defaults[0];
    }

    $todo = [];
    foreach ($requested as $slug) {
      if (!isset($themes[$slug]) || isset($in_use[$slug]) || $slug === $keep_default) {
        continue;
      }
      $todo[] = $slug;
    }
    if (empty($todo)) {
      return $this->action_result($action_id, $type, 'skipped', 'None of these themes can be deleted: they are in use, missing, or the default theme kept as a fallback. Nothing was changed.');
    }
    WP_Filesystem();
    $deleted = 0;
    foreach ($todo as $slug) {
      $result = delete_theme($slug);
      if ($result === true) {
        $deleted++;
      }
    }
    if ($deleted === 0) {
      return $this->action_result($action_id, $type, 'failed', 'WordPress could not delete the themes. Nothing was changed.');
    }
    return $this->action_result($action_id, $type, 'applied', sprintf('%d theme(s) deleted; a default theme stays as the fallback.', $deleted), ['deleted' => $deleted]);
  }

  /**
   * set_plugin_auto_updates: turns on automatic updates for every installed
   * plugin, or restores the list that was set before (undo).
   */
  private function apply_plugin_auto_updates_action($action_id, $payload) {
    $type = 'set_plugin_auto_updates';
    if ($this->auto_updater_disabled() === true || $this->plugin_auto_updates_allowed() === false) {
      return $this->action_result($action_id, $type, 'failed', 'Automatic updates are switched off for this site by its configuration or host. Nothing was changed.');
    }
    $previous = $this->plugin_file_list(get_site_option('auto_update_plugins', []));
    if (isset($payload['restore'])) {
      $files = $this->plugin_file_list((array) $payload['restore']);
      update_site_option('auto_update_plugins', $files);
      return $this->action_result($action_id, $type, 'applied', 'Plugin auto-update settings restored.', ['pluginsEnabled' => count($files)]);
    }
    $installed = array_keys(get_plugins());
    $files = array_values(array_unique(array_merge($previous, $installed)));
    update_site_option('auto_update_plugins', $files);
    return $this->action_result(
      $action_id, $type, 'applied',
      sprintf('Automatic updates are on for %d plugin(s).', count($installed)),
      ['pluginsEnabled' => count($installed)],
      ['id' => $action_id . '-rollback', 'type' => $type, 'payload' => ['restore' => $previous]]
    );
  }

  /** Reminder on other admin screens while proposals are waiting. */
  public function pending_actions_notice() {
    if (!current_user_can('manage_options')) {
      return;
    }
    $screen = function_exists('get_current_screen') ? get_current_screen() : null;
    if ($screen && $screen->id === 'toplevel_page_getsafe360') {
      return;
    }
    $count = count($this->get_pending_actions());
    if ($count === 0) {
      return;
    }
    echo '<div class="notice notice-info"><p>' . wp_kses(sprintf(
      /* translators: %1$d: number of proposals; %2$s and %3$s wrap the link to the plugin page. */
      _n('GetSafe 360 AI has %1$d security change waiting for your approval. %2$sReview it%3$s', 'GetSafe 360 AI has %1$d security changes waiting for your approval. %2$sReview them%3$s', $count, 'getsafe-360-ai'),
      $count,
      '<a href="' . esc_url(admin_url('admin.php?page=getsafe360')) . '">',
      '</a>'
    ), self::INLINE_HTML) . '</p></div>';
  }

  /**
   * GET /wp-json/getsafe360/v1/fixes
   * Lists all applied fix IDs with their snippets and metadata.
   */
  public function route_list_fixes(\WP_REST_Request $req) {
    $injections = get_option('getsafe360_seo_injections', []);
    $fix_log    = get_option('getsafe360_fix_log', []);

    $fixes = [];
    foreach ($injections as $id => $snippet) {
      $log_entry = isset($fix_log[$id]) ? $fix_log[$id] : [];
      $fixes[] = [
        'id'        => $id,
        'snippet'   => $snippet,
        'title'     => isset($log_entry['title']) ? $log_entry['title'] : '',
        'section'   => isset($log_entry['section']) ? $log_entry['section'] : '',
        'appliedAt' => isset($log_entry['appliedAt']) ? $log_entry['appliedAt'] : '',
        'status'    => 'applied',
      ];
    }

    return [
      'success' => true,
      'count'   => count($fixes),
      'fixes'   => $fixes,
    ];
  }

  /**
   * DELETE /wp-json/getsafe360/v1/fixes/:id
   * Removes a specific fix snippet from wp_head output.
   * Used by the SaaS rollback system.
   */
  public function route_delete_fix(\WP_REST_Request $req) {
    $fix_id = $req->get_param('id');

    $injections = get_option('getsafe360_seo_injections', []);
    $fix_log    = get_option('getsafe360_fix_log', []);

    if (!isset($injections[$fix_id])) {
      return new \WP_Error(
        'fix_not_found',
        'Fix not found: ' . $fix_id,
        ['status' => 404]
      );
    }

    // Remove from injections (stops it from being output in wp_head)
    unset($injections[$fix_id]);
    update_option('getsafe360_seo_injections', $injections);

    // Mark as rolled back in the fix log
    if (isset($fix_log[$fix_id])) {
      $fix_log[$fix_id]['status']    = 'rolled_back';
      $fix_log[$fix_id]['rolledBackAt'] = current_time('mysql');
      update_option('getsafe360_fix_log', $fix_log);
    }

    return [
      'success'   => true,
      'deletedId' => $fix_id,
      'message'   => 'Fix removed from wp_head output.',
    ];
  }

  /**
   * GET /wp-json/getsafe360/v1/capabilities
   * Reports what this plugin version can do, used by the SaaS loop runner.
   */
  public function route_capabilities(\WP_REST_Request $req) {
    return [
      'connectorVersion'   => self::VERSION,
      'siteUrl'            => get_site_url(),
      'capabilities'       => [
        'headSnippetInjection' => true,
        'jsonLdInjection'      => true,
        'metaTagInjection'     => true,
        'snippetDelete'        => true,
        'snippetList'          => true,
        'postRevisionCreate'   => false,
        'mediaAltUpdate'       => false,
        'optionUpdate'         => false,
        'actionGateway'        => true,
        'securityDisableXmlrpc' => true,
        'securityBlockUserEnumeration' => true,
        'securityHeaders'      => true,
        'siteAudit'            => true,
        'rollback'             => true,
        'securityDisableFileEditor' => true,
        'securityDefaultRole'  => true,
        'securityConfigPermissions' => true,
        // 1.14: updates and core file repairs are made in WordPress itself, never by the connector.
        'autoUpdatesCore'      => false,
        'autoUpdatesPlugins'   => true,
        'databaseCleanup'      => true,
        'pluginUpdates'        => false,
        'coreIntegrity'        => false,
        'coreIntegrityScan'    => true,
        // 1.14: security settings are proposed and wait for the administrator's approval in wp-admin.
        'ownerApproval'        => true,
        // 1.46: the administrator can let security changes apply without waiting for approval.
        'autoApply'            => $this->auto_apply_enabled(),
        // 1.47: delete plugins and themes that are not in use (named by the person in the dashboard).
        'deleteUnused'         => $this->can_delete_files(),
        'ownerApprovalTypes'   => array_keys(self::APPROVAL_HANDLERS),
        'securityCsp'          => true,
        'llmsTxt'              => true,
        'aiCrawlerRules'       => true,
        'schemaGaps'           => true,
        'seoMeta'              => true,
        'socialTags'           => $this->output_enhancement_supported(),
        'canonical'            => $this->output_enhancement_supported(),
        'sitemap'              => true,
        'articleSignals'       => $this->output_enhancement_supported(),
        'h1Fallback'           => $this->output_enhancement_supported(),
        'schemaRepair'         => $this->output_enhancement_supported(),
        'pageLanguage'         => $this->output_enhancement_supported(),
        'shareImage'           => true,
        'pageSchema'           => $this->output_enhancement_supported(),
        'pageJsonld'           => true,
        'imageAlt'             => true,
        'redirects'            => true,
        'searchVisibility'     => true,
        'attachmentPages'      => true,
        'archiveNoindex'       => true,
        'conditionalGet'       => !class_exists('WooCommerce'),
        'metaFallback'         => $this->output_enhancement_supported() && $this->seo_plugin() === null,
        'titleFallback'        => $this->output_enhancement_supported() && $this->seo_plugin() === null,
        'viewport'             => $this->output_enhancement_supported(),
        'hreflangDefault'      => $this->output_enhancement_supported(),
        'favicon'              => $this->output_enhancement_supported(),
        'thinTermNoindex'      => true,
        'indexNow'             => true,
        'crawlTraps'           => !file_exists(ABSPATH . 'robots.txt') && $this->serves_domain_root(),
        'pageSocialImages'     => $this->output_enhancement_supported(),
        'headingFix'           => $this->output_enhancement_supported(),
      ],
      'seo'                => $this->seo_environment(),
    ];
  }
}

new GetSafe360_AI();
