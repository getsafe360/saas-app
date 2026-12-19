<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.41: a page whose head has no <title> gets one built the WordPress way.

require_once __DIR__ . '/helpers.php';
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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-tf', 'type' => 'set_title_fallback', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function head_for($args, $existing = '') {
  $q = new WP_Query();
  $q->query($args);
  $GLOBALS['wp_query'] = $q;
  $GLOBALS['wp_the_query'] = $q;
  if ($q->have_posts()) $q->the_post();
  return gs_head($existing);
}
function titles($head) {
  preg_match_all('~<title[^>]*>(.*?)</title>~is', $head, $m);
  return array_map(function ($t) { return html_entity_decode($t, ENT_QUOTES, 'UTF-8'); }, $m[1]);
}

delete_option('getsafe360_title_fallback');
$GLOBALS['old_name'] = get_option('blogname');
update_option('blogname', 'Tea & Co');
$a = wp_insert_post(['post_title' => 'Brewing guide', 'post_content' => 'Text.', 'post_status' => 'publish', 'post_type' => 'page']);

check(titles(head_for(['page_id' => $a])) === [], 'nothing is added while the setting is off');

$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_title_fallback'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
$t = titles(head_for(['page_id' => $a]));
check(count($t) === 1 && strpos($t[0], 'Brewing guide') !== false && strpos($t[0], 'Tea & Co') !== false, 'a page without a title gets page title and site name');
check(strpos(head_for(['page_id' => $a]), 'Tea &amp; Co') !== false, 'the title is escaped');
check(titles(head_for(['page_id' => $a], '<title>Mine</title>')) === ['Mine'], 'an existing title is never replaced or doubled');
check(count(titles(head_for(['page_id' => $a], '<title></title>'))) === 2 && titles(head_for(['page_id' => $a], '<title></title>'))[1] !== '', 'an empty title tag does not count');

check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_title_fallback'), 'undo switches it off');
check(titles(head_for(['page_id' => $a])) === [], 'and pages are left without a title again');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(array_key_exists('titleFallback', rest_do_request($req)->get_data()['capabilities']), 'the capability is reported');

delete_option('getsafe360_title_fallback');
update_option('blogname', $GLOBALS['old_name']);
exit($GLOBALS['fails'] ? 1 : 0);
