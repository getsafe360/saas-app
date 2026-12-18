<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.37: IndexNow tells search engines about published and updated pages once the owner turned it on.

require_once __DIR__ . '/helpers.php';

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
$GLOBALS['key'] = hash('sha256', 'integration-token');
// A real host name is needed: the plugin sends nothing from an IP address or localhost.
$GLOBALS['urls'] = [get_option('home'), get_option('siteurl')];
update_option('home', 'https://example.test');
update_option('siteurl', 'https://example.test');
update_option('blog_public', '1');
delete_option('getsafe360_indexnow');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-in', 'type' => 'set_indexnow', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function pull_seo() {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  return rest_do_request($req)->get_data()['seo'];
}

// Every request the plugin makes is caught here: nothing leaves the test.
$GLOBALS['sent'] = [];
add_filter('pre_http_request', function ($pre, $args, $url) {
  if (strpos($url, 'indexnow') !== false) $GLOBALS['sent'][] = ['url' => $url, 'body' => json_decode($args['body'], true), 'blocking' => $args['blocking']];
  return ['headers' => [], 'body' => '', 'response' => ['code' => 200, 'message' => 'OK'], 'cookies' => [], 'filename' => null];
}, 10, 3);

$plugin = gs_connector();
$flush = function () use ($plugin) { $GLOBALS['sent'] = []; };

// --- Off: nothing is queued or sent ---
$id = wp_insert_post(['post_title' => 'Before', 'post_content' => 'x', 'post_status' => 'publish']);
$plugin->send_indexnow();
check(!$GLOBALS['sent'], 'nothing is sent while it is off');
check(pull_seo()['indexNow']['on'] === false, 'the connector reports it as off');

// --- On ---
$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && is_array(get_option('getsafe360_indexnow')), 'switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
$key = get_option('getsafe360_indexnow')['key'];
check(preg_match('/^[A-Za-z0-9]{32}$/', $key) === 1, 'a random key of letters and digits is made');
$path = wp_parse_url(home_url('/'), PHP_URL_PATH) ?: '/';
check($plugin->indexnow_key_response($path . $key . '.txt') === $key, 'the key file answers with the key');
check($plugin->indexnow_key_response($path . 'other.txt') === null, 'other paths are not the key file');
$plugin->send_indexnow();
check(count($GLOBALS['sent']) === 1 && $GLOBALS['sent'][0]['body']['urlList'] === [home_url('/')], 'switching on announces the home page once');
check($GLOBALS['sent'][0]['url'] === 'https://api.indexnow.org/indexnow' && $GLOBALS['sent'][0]['blocking'] === false, 'one non-blocking request to the IndexNow address');
$b = $GLOBALS['sent'][0]['body'];
check($b['host'] === 'example.test' && $b['key'] === $key && $b['keyLocation'] === home_url('/' . $key . '.txt'), 'host, key and key location are sent');
$flush();

// --- Publishing and updating ---
$post = wp_insert_post(['post_title' => 'Fresh page', 'post_content' => 'x', 'post_status' => 'publish']);
$update = wp_insert_post(['ID' => $id, 'post_title' => 'Before, updated', 'post_content' => 'y', 'post_status' => 'publish']);
$plugin->send_indexnow();
$list = $GLOBALS['sent'][0]['body']['urlList'] ?? [];
check(count($GLOBALS['sent']) === 1 && in_array(get_permalink($post), $list, true) && in_array(get_permalink($id), $list, true), 'a new and an updated page go out together in one request');
$flush();
wp_insert_post(['post_title' => 'A draft', 'post_content' => 'x', 'post_status' => 'draft']);
wp_insert_post(['post_title' => 'Secret', 'post_content' => 'x', 'post_status' => 'publish', 'post_password' => 'pw']);
$plugin->send_indexnow();
check(!$GLOBALS['sent'], 'drafts and password-protected pages are not announced');
$s = pull_seo()['indexNow'];
check($s['on'] === true && $s['sent'] >= 3 && $s['last'] > 0, 'the connector counts what was sent');

// --- Only a live site, never while hidden ---
add_filter('getsafe360_indexnow_environment_ok', '__return_false');
wp_insert_post(['post_title' => 'On staging', 'post_content' => 'x', 'post_status' => 'publish']);
$plugin->send_indexnow();
check(!$GLOBALS['sent'], 'a staging copy sends nothing');
remove_filter('getsafe360_indexnow_environment_ok', '__return_false');
update_option('blog_public', '0');
wp_insert_post(['post_title' => 'Hidden site', 'post_content' => 'x', 'post_status' => 'publish']);
$plugin->send_indexnow();
check(!$GLOBALS['sent'], 'nothing is sent while search engines are asked to stay away');
update_option('blog_public', '1');

// --- Twice, undo, refusals ---
check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && get_option('getsafe360_indexnow') === false, 'undo switches it off and removes the key');
check($plugin->indexnow_key_response($path . $key . '.txt') === null, 'the key file is gone');
wp_insert_post(['post_title' => 'After undo', 'post_content' => 'x', 'post_status' => 'publish']);
$plugin->send_indexnow();
check(!$GLOBALS['sent'], 'nothing is sent after undo');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');
update_option('blog_public', '0');
check(run_action(['enabled' => true])['status'] === 'failed' && get_option('getsafe360_indexnow') === false, 'refused while the whole site is hidden from search engines');
update_option('blog_public', '1');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['indexNow'] === true, 'the capability is reported');

delete_option('getsafe360_indexnow');
update_option('home', $GLOBALS['urls'][0]);
update_option('siteurl', $GLOBALS['urls'][1]);
exit($GLOBALS['fails'] ? 1 : 0);
