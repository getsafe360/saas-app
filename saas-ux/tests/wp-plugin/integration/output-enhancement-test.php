<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.28.1 (plugin review): whole-page changes go through WordPress's template enhancement output
// buffer (6.9+). The plugin opens no output buffer of its own and prints no <style> tag.

require_once __DIR__ . '/helpers.php';
$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

$src = file_get_contents(dirname(__DIR__, 3) . '/public/wp-plugin/getsafe-360-ai.php');
if ($src === false) $src = file_get_contents(WP_PLUGIN_DIR . '/getsafe-360-ai/getsafe-360-ai.php');
check($src !== false && strpos($src, 'ob_start(') === false, 'the plugin never calls ob_start()');
check(strpos($src, "'<style") === false && strpos($src, '"<style') === false, 'the plugin prints no <style> tag');

$c = gs_connector();
$supported = function_exists('wp_start_template_enhancement_output_buffer');
check($supported, 'this WordPress has the template enhancement output buffer (6.9+)');

// With a feature on, the plugin asks WordPress for its buffer on a front-end request, and not otherwise.
update_option('getsafe360_page_language', 1);
remove_all_filters('wp_template_enhancement_output_buffer');
$c->maybe_enhance_output();
check((bool) has_filter('wp_template_enhancement_output_buffer', [$c, 'enhance_output']), 'a switched-on feature registers the filter');
delete_option('getsafe360_page_language');
remove_all_filters('wp_template_enhancement_output_buffer');
$c->maybe_enhance_output();
check(!has_filter('wp_template_enhancement_output_buffer', [$c, 'enhance_output']), 'no feature, no filter');

// A response that is not a whole page is returned as it is.
update_option('getsafe360_page_language', 1);
check($c->enhance_output('{"json":true}') === '{"json":true}', 'a response without <html> is untouched');
check(strpos($c->enhance_output('<!doctype html><html><head></head><body></body></html>'), '<html lang="') !== false, 'a whole page is enhanced');
delete_option('getsafe360_page_language');

// The heading style is an enqueued stylesheet with inline CSS.
update_option('getsafe360_heading_fix', ['enabled' => true, 'css' => 'h2.gs360-h1{font-size:2em}']);
$c->enqueue_heading_css();
check(wp_style_is('getsafe360-heading-fix', 'enqueued'), 'the heading style is enqueued');
$inline = wp_styles()->get_data('getsafe360-heading-fix', 'after');
check(is_array($inline) && strpos(implode('', $inline), 'h2.gs360-h1{font-size:2em}') !== false, 'with its CSS added by wp_add_inline_style');
$page = $c->enhance_output('<!doctype html><html><head></head><body><h1>A</h1><h1>B</h1></body></html>');
check(strpos($page, '<h2 class="gs360-h1">B</h2>') !== false && strpos($page, '<style') === false, 'a second H1 becomes an H2 and no style tag is printed');
delete_option('getsafe360_heading_fix');
wp_dequeue_style('getsafe360-heading-fix');

exit($GLOBALS['fails'] ? 1 : 0);
