<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.22: keep WordPress's sitemap on and name it in robots.txt; undo removes the switch.

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
delete_option('getsafe360_sitemap');
delete_option('getsafe360_ai_crawler_rules');
update_option('blog_public', '1');
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-sitemap', 'type' => 'set_sitemap', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function robots($start = "User-agent: *\nDisallow: /wp-admin/\n") {
  return apply_filters('robots_txt', $start, (bool) get_option('blog_public'));
}

// WordPress adds its own Sitemap line to robots.txt; a theme or plugin can drop it. Simulate that.
$core = wp_sitemaps_get_server();
foreach (['add_robots'] as $method) {
  foreach ([0, 10] as $priority) remove_filter('robots_txt', [$core, $method], $priority);
}
// Another plugin switches the core sitemap off.
$off = function () { return false; };
add_filter('wp_sitemaps_enabled', $off, 10);
check(wp_sitemaps_get_server()->sitemaps_enabled() === false, 'the sitemap is off before the fix');
check(strpos(robots(), 'Sitemap:') === false, 'and robots.txt does not name one');

$on = run_action(['enabled' => true]);
check($on['status'] === 'applied' && (bool) get_option('getsafe360_sitemap'), 'the sitemap switch is on');
check($on['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
check(wp_sitemaps_get_server()->sitemaps_enabled() === true, 'WordPress publishes its sitemap again');
$robots = robots();
check(substr_count($robots, 'Sitemap:') === 1 && strpos($robots, 'sitemap') !== false, 'robots.txt names the sitemap once');
check(substr_count(robots("User-agent: *\nSitemap: https://example.com/map.xml\n"), 'Sitemap:') === 1, 'a Sitemap line another plugin wrote is not doubled');

// "Discourage search engines" stays absolute.
update_option('blog_public', '0');
check(run_action(['enabled' => true])['status'] === 'failed', 'refused while search engines are discouraged');
check(strpos(apply_filters('robots_txt', "User-agent: *\nDisallow: /\n", false), 'Sitemap:') === false, 'no sitemap line while hidden');
update_option('blog_public', '1');

// Refusals and undo.
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');
$undo = run_action($on['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_sitemap'), 'undo switches it off');
check(wp_sitemaps_get_server()->sitemaps_enabled() === false && strpos(robots(), 'Sitemap:') === false, 'and the other plugin\'s choice is back');
remove_filter('wp_sitemaps_enabled', $off, 10);

// Capability.
$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['sitemap'] === true, 'the capability is reported');

exit($GLOBALS['fails'] ? 1 : 0);
