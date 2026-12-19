<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.42: a page whose head has no viewport tag gets the standard one.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-vp', 'type' => 'set_viewport', 'payload' => $payload]]]));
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
function viewports($head) {
  preg_match_all('/<meta name="viewport" content="([^"]*)">/i', $head, $m);
  return $m[1];
}

delete_option('getsafe360_viewport');
$a = wp_insert_post(['post_title' => 'Plain page', 'post_content' => 'Text.', 'post_status' => 'publish', 'post_type' => 'page']);

check(viewports(head_for(['page_id' => $a])) === [], 'nothing is added while the setting is off');

$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_viewport'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
check(viewports(head_for(['page_id' => $a])) === ['width=device-width, initial-scale=1'], 'a page without a viewport tag gets the standard one');
check(viewports(head_for(['page_id' => $a], '<meta name="viewport" content="width=1024">')) === ['width=1024'], 'an existing viewport tag is never replaced or doubled');

check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_viewport'), 'undo switches it off');
check(viewports(head_for(['page_id' => $a])) === [], 'and pages are left without a viewport tag again');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(array_key_exists('viewport', rest_do_request($req)->get_data()['capabilities']), 'the capability is reported');

delete_option('getsafe360_viewport');
exit($GLOBALS['fails'] ? 1 : 0);
