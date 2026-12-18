<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.14.2 (plugin review): whole-page changes go through WordPress's template enhancement output
// buffer (6.9+). The plugin opens no output buffer of its own and prints no <style> tag.

require_once __DIR__ . '/helpers.php';
$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

$src = file_get_contents(dirname(__DIR__, 3) . '/public/wp-plugin/getsafe-360-ai.php');
check($src !== false && strpos($src, 'ob_start(') === false, 'the plugin never calls ob_start()');
check(strpos($src, "'<style") === false && strpos($src, '"<style') === false, 'the plugin prints no <style> tag');

$c = gs_connector();
check(function_exists('wp_start_template_enhancement_output_buffer'), 'this WordPress has the template enhancement output buffer (6.9+)');

delete_option('getsafe360_social_tags');
delete_option('getsafe360_heading_fix');
remove_all_filters('wp_template_enhancement_output_buffer');
$c->maybe_enhance_output();
check(!has_filter('wp_template_enhancement_output_buffer', [$c, 'enhance_output']), 'no feature, no filter');
update_option('getsafe360_heading_fix', ['enabled' => true, 'css' => '']);
$c->maybe_enhance_output();
check((bool) has_filter('wp_template_enhancement_output_buffer', [$c, 'enhance_output']), 'a switched-on feature registers the filter');
remove_all_filters('wp_template_enhancement_output_buffer');

check($c->enhance_output('{"json":true}') === '{"json":true}', 'a response without <html> is untouched');
$page = $c->enhance_output('<!doctype html><html><head></head><body><h1>A</h1><h1>B</h1></body></html>');
check(strpos($page, '<h2 class="gs360-h1">B</h2>') !== false && strpos($page, '<style') === false, 'a second H1 becomes an H2 and no style tag is printed');
delete_option('getsafe360_heading_fix');

exit($GLOBALS['fails'] ? 1 : 0);
