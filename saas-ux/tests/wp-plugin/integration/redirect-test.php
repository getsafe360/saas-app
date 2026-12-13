<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.18: 301 rules for missing addresses, exact paths only, never over a real page, with undo.

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-redirect', 'type' => 'set_redirect', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function request_at($path, $as_404 = true) {
  $_SERVER['REQUEST_URI'] = $path;
  $GLOBALS['wp_query'] = new WP_Query();
  if ($as_404) $GLOBALS['wp_query']->set_404();
  $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
  $seen = [];
  add_filter('wp_redirect', function ($location, $status) use (&$seen) { $seen = [$location, $status]; return false; }, 0, 2);
  $plugin = $GLOBALS['getsafe360_plugin_for_test'];
  $plugin->maybe_redirect();
  remove_all_filters('wp_redirect');
  return $seen;
}

// The plugin instance that registered the hooks.
$GLOBALS['getsafe360_plugin_for_test'] = null;
global $wp_filter;
foreach ($wp_filter['template_redirect']->callbacks[1] ?? [] as $cb) {
  if (is_array($cb['function']) && $cb['function'][1] === 'maybe_redirect') $GLOBALS['getsafe360_plugin_for_test'] = $cb['function'][0];
}
check($GLOBALS['getsafe360_plugin_for_test'] !== null, 'the redirect handler is hooked on template_redirect');

$page = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Cakes', 'post_name' => 'cakes-redirect', 'post_content' => 'Cakes.']);
$wedding = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Wedding', 'post_name' => 'wedding-redirect', 'post_content' => 'Wedding.']);

// --- Set ---
$r = run_action(['from' => '/old-cakes/', 'to' => '/cakes-redirect/']);
check($r['status'] === 'applied', 'a rule is saved for a missing address');
check(get_option('getsafe360_redirects') === ['/old-cakes' => '/cakes-redirect'], 'it is stored normalised, without trailing slashes');
check($r['rollback']['payload'] === ['from' => '/old-cakes', 'to' => null, 'restore' => true], 'the undo removes the rule');

// --- It redirects a 404 and nothing else ---
$seen = request_at('/old-cakes/');
check($seen && $seen[1] === 301 && $seen[0] === home_url('/cakes-redirect'), 'a missing address gets a 301 to the new one');
check(request_at('/old-cakes?utm=1') && true, 'a query string does not break the lookup');
check(request_at('/old-cakes', false) === [], 'an address that does not 404 is never redirected');
check(request_at('/something-else') === [], 'an address without a rule is not redirected');
check($GLOBALS['getsafe360_plugin_for_test']->redirect_target_for('/OLD-CAKES') === null, 'matching is exact');

// --- Refusals ---
check(run_action(['from' => '/cakes-redirect', 'to' => '/wedding-redirect'])['status'] === 'failed', 'an address that has a page is refused');
check(run_action(['from' => '/loop-a', 'to' => '/loop-a'])['status'] === 'failed', 'a rule to itself is refused');
check(run_action(['from' => '/b-old', 'to' => '/old-cakes'])['status'] === 'failed', 'a target that is itself redirected is refused (no chains)');
check(run_action(['from' => '/cakes-redirect-x', 'to' => '/b-old'])['status'] === 'applied', 'a normal second rule is accepted');
check(run_action(['from' => '/b-old', 'to' => '/cakes-redirect-x'])['status'] === 'failed', 'an address that is already a target is refused (no chains)');
foreach (['https://evil.example/x', '//evil.example/x', 'relative', '/wp-admin/x', '/wp-json/x', '/a\\b'] as $bad) {
  check(run_action(['from' => '/ok-from', 'to' => $bad])['status'] === 'failed', "an unusable target is refused: $bad");
}
check(run_action(['from' => '/', 'to' => '/cakes-redirect'])['status'] === 'failed', 'the home address cannot be redirected');
check(run_action(['from' => '/ok-from'])['status'] === 'failed', 'a rule without a target is refused');
check(run_action(['from' => '/wp-admin/x', 'to' => '/cakes-redirect'])['status'] === 'failed', 'wp-admin paths are refused');

// --- Replacing and undoing ---
$r2 = run_action(['from' => '/old-cakes', 'to' => '/wedding-redirect']);
check($r2['status'] === 'applied' && get_option('getsafe360_redirects')['/old-cakes'] === '/wedding-redirect', 'a rule can point somewhere else');
check($r2['rollback']['payload']['to'] === '/cakes-redirect', 'the undo names the previous target');
check(run_action($r2['rollback']['payload'])['status'] === 'applied' && get_option('getsafe360_redirects')['/old-cakes'] === '/cakes-redirect', 'undo restores the previous target');
check(run_action(['from' => '/old-cakes', 'to' => null, 'restore' => true])['status'] === 'applied', 'a rule can be removed');
run_action(['from' => '/cakes-redirect-x', 'to' => null, 'restore' => true]);
check(get_option('getsafe360_redirects', 'none') === 'none', 'removing the last rule deletes the option: ' . wp_json_encode(get_option('getsafe360_redirects')));

// --- Limit ---
$rules = [];
for ($i = 0; $i < 200; $i++) $rules['/gone-' . $i] = '/cakes-redirect';
update_option('getsafe360_redirects', $rules, false);
check(run_action(['from' => '/one-more', 'to' => '/cakes-redirect'])['status'] === 'failed', 'more than 200 rules are refused');
delete_option('getsafe360_redirects');

// --- Capability ---
$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['redirects'] === true, 'the capability is reported');

// Leave one rule stored: the uninstall test checks it is removed with the plugin.
run_action(['from' => '/old-cakes', 'to' => '/cakes-redirect']);

exit($GLOBALS['fails'] ? 1 : 0);
