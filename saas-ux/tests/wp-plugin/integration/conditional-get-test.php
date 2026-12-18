<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.29: pages send Last-Modified, and crawlers that already have the page get a 304.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-cg', 'type' => 'set_conditional_get', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function pull_seo() {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  return rest_do_request($req)->get_data()['seo'];
}
/** The headers WordPress would send for a front-end page, as a given visitor. */
function headers_for($agent, $since = null, $existing = []) {
  // One page for every request: saving a page moves the change date, which these checks must control themselves.
  static $id = null;
  if ($id === null) $id = wp_insert_post(['post_title' => 'Revalidation test', 'post_content' => 'x', 'post_status' => 'publish']);
  $GLOBALS['wp_query'] = new WP_Query();
  $GLOBALS['wp_query']->query(['p' => $id]);
  $_SERVER['REQUEST_METHOD'] = 'GET';
  $_SERVER['HTTP_USER_AGENT'] = $agent;
  unset($_SERVER['HTTP_IF_MODIFIED_SINCE'], $_SERVER['HTTP_IF_NONE_MATCH']);
  if ($since !== null) $_SERVER['HTTP_IF_MODIFIED_SINCE'] = $since;
  return apply_filters('wp_headers', $existing, $GLOBALS['wp']);
}

add_filter('getsafe360_exit_after_304', '__return_false');
delete_option('getsafe360_conditional_get');
delete_option('getsafe360_change_stamp');

// --- Off: nothing changes ---
$h = headers_for('Googlebot/2.1');
check(!isset($h['Last-Modified']) && !isset($h['Cache-Control']), 'no headers are added while the setting is off');
check(pull_seo()['conditionalGet'] === false, 'the connector reports the setting off');

// --- On ---
$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_conditional_get'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
check(pull_seo()['conditionalGet'] === true, 'the connector reports the setting on');
check(run_action(['enabled' => true])['status'] === 'skipped', 'switching it on twice changes nothing');
$stamp = (int) get_option('getsafe360_change_stamp');
check($stamp > 0, 'the change date starts when it is switched on');

$h = headers_for('Mozilla/5.0 (X11) Firefox/130.0');
check(($h['Last-Modified'] ?? '') === gmdate('D, d M Y H:i:s', (int) get_option('getsafe360_change_stamp')) . ' GMT', 'visitors get the change date');
check(($h['Cache-Control'] ?? '') === 'max-age=0, must-revalidate', 'visitors get an explicit revalidation rule');

// A save moves the date, so it is later than the old one.
$before = (int) get_option('getsafe360_change_stamp');
update_option('getsafe360_change_stamp', $before - 100, true);
wp_insert_post(['post_title' => 'Moves the date', 'post_content' => 'x', 'post_status' => 'publish']);
check((int) get_option('getsafe360_change_stamp') > $before - 100, 'saving a post moves the change date');
$stamp = (int) get_option('getsafe360_change_stamp');
$http = gmdate('D, d M Y H:i:s', $stamp) . ' GMT';

// --- 304 only for crawlers that already have the current version ---
$GLOBALS['sent'] = null;
add_filter('status_header', function ($header, $code) { $GLOBALS['sent'] = $code; return $header; }, 10, 2);
headers_for('Googlebot/2.1 (+http://www.google.com/bot.html)', $http);
check($GLOBALS['sent'] === 304, 'a crawler with the current version gets 304');
$GLOBALS['sent'] = null;
headers_for('Googlebot/2.1', gmdate('D, d M Y H:i:s', $stamp - 3600) . ' GMT');
check($GLOBALS['sent'] === null, 'a crawler with an older version gets the full page');
$GLOBALS['sent'] = null;
headers_for('Mozilla/5.0 Firefox/130.0', $http);
check($GLOBALS['sent'] === null, 'a browser with the current version still gets the full page');
$GLOBALS['sent'] = null;
headers_for('GPTBot/1.2', $http);
check($GLOBALS['sent'] === 304, 'an AI crawler gets 304 too');

// --- Left alone ---
$h = headers_for('Googlebot/2.1', null, ['Last-Modified' => 'Mon, 01 Jan 2024 00:00:00 GMT']);
check($h['Last-Modified'] === 'Mon, 01 Jan 2024 00:00:00 GMT', 'a date another plugin already sent is kept');
$_COOKIE['comment_author_abc'] = 'x';
$h = headers_for('Googlebot/2.1');
check(!isset($h['Last-Modified']), 'a visitor who left a comment is skipped');
unset($_COOKIE['comment_author_abc']);
$_SERVER['REQUEST_METHOD'] = 'POST';
$GLOBALS['wp_query'] = new WP_Query();
check(!isset(apply_filters('wp_headers', [], $GLOBALS['wp'])['Last-Modified']), 'a POST request is skipped');
$_SERVER['REQUEST_METHOD'] = 'GET';

// --- Undo ---
$r = run_action(['enabled' => false]);
check($r['status'] === 'applied' && !get_option('getsafe360_conditional_get') && !get_option('getsafe360_change_stamp'), 'switching it off removes the settings');
check(!isset(headers_for('Googlebot/2.1')['Last-Modified']), 'no headers after Undo');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a payload without yes/no is refused');
check(has_filter('wp_headers') !== false, 'the filter stays registered, and does nothing while off');

exit($GLOBALS['fails'] ? 1 : 0);
