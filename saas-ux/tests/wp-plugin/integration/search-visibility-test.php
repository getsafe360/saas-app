<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.19: switch off "Discourage search engines" on request, undo switches it back on.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-visibility', 'type' => 'set_search_visibility', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function pull_seo() {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  return rest_do_request($req)->get_data()['seo'];
}

// --- Already visible: nothing to do ---
update_option('blog_public', '1');
$r = run_action(['visible' => true]);
check($r['status'] === 'skipped' && (int) get_option('blog_public') === 1, 'a site that is already visible is left alone');

// --- Hidden: show it ---
update_option('blog_public', '0');
check(pull_seo()['searchVisible'] === false, 'the connector reports that the site is hidden');
$r = run_action(['visible' => true]);
check($r['status'] === 'applied' && (int) get_option('blog_public') === 1, 'the site is shown to search engines');
check(pull_seo()['searchVisible'] === true, 'the connector now reports it as visible');
check($r['rollback']['payload'] === ['visible' => false, 'restore' => true], 'the undo hides it again');

// --- Undo ---
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && (int) get_option('blog_public') === 0, 'undo asks search engines to stay away again');
check($undo['rollback']['payload']['visible'] === true, 'and can be undone in turn');

// --- Refusals ---
check(run_action(['visible' => false])['status'] === 'failed' && (int) get_option('blog_public') === 0, 'hiding is refused unless it is an undo');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['visible' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');
check(run_action(['visible' => false, 'restore' => true])['status'] === 'skipped', 'an undo that changes nothing is skipped');

// --- Capability ---
$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['searchVisibility'] === true, 'the capability is reported');

// Leave the site visible, as installed.
update_option('blog_public', '1');

exit($GLOBALS['fails'] ? 1 : 0);
