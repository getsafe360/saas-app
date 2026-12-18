<?php
// Shared by the integration tests (loaded with require_once from each test file).

/** The plugin instance, found through a hook it registers. */
function gs_connector() {
  foreach ($GLOBALS['wp_filter']['template_redirect']->callbacks as $callbacks) {
    foreach ($callbacks as $cb) {
      if (is_array($cb['function']) && $cb['function'][0] instanceof GetSafe360_AI) return $cb['function'][0];
    }
  }
  return null;
}

/**
 * The <head> as a visitor's browser gets it: what wp_head printed, then what the plugin adds when
 * WordPress passes the finished page to its template enhancement filter.
 */
function gs_head($wp_head_output) {
  $page = gs_connector()->enhance_output('<!doctype html><html><head>' . $wp_head_output . '</head><body><p>x</p></body></html>');
  preg_match('/<head>(.*)<\/head>/s', $page, $m);
  return $m[1];
}

/** wp_head printed on its own, then passed through gs_head(). */
function gs_wp_head($before = null) {
  ob_start();
  do_action('wp_head');
  return gs_head(ob_get_clean());
}
