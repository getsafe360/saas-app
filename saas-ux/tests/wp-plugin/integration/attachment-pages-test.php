<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.26: switch off media file pages (WordPress 6.4+) on request; turning them on is only an undo.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-media', 'type' => 'set_attachment_pages', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function pull_seo() {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  return rest_do_request($req)->get_data()['seo'];
}

if (version_compare(get_bloginfo('version'), '6.4', '<')) {
  check(run_action(['enabled' => false])['status'] === 'failed', 'refused before WordPress 6.4');
  check(pull_seo()['attachmentPages'] === null, 'and reported as unsupported');
  exit($GLOBALS['fails'] ? 1 : 0);
}

wp_insert_attachment(['post_title' => 'Photo', 'post_mime_type' => 'image/jpeg', 'post_status' => 'inherit'], 'photo.jpg');

// --- An upgraded site: media pages on ---
update_option('wp_attachment_pages_enabled', '1');
check(pull_seo()['attachmentPages'] === true, 'the connector reports media pages as on');
check(pull_seo()['mediaCount'] >= 1, 'and how many files there are');

$r = run_action(['enabled' => false]);
check($r['status'] === 'applied' && get_option('wp_attachment_pages_enabled') === '0', 'media pages are switched off');
check(pull_seo()['attachmentPages'] === false, 'the connector now reports them as off');
check($r['rollback']['payload'] === ['enabled' => true, 'restore' => true], 'the undo switches them on again');

// Already off: nothing to do.
check(run_action(['enabled' => false])['status'] === 'skipped', 'switching off twice changes nothing');

// --- Undo ---
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && get_option('wp_attachment_pages_enabled') === '1', 'undo switches media pages on again');
check($undo['rollback']['payload']['enabled'] === false, 'and can be undone in turn');

// --- Refusals ---
update_option('wp_attachment_pages_enabled', '0');
check(run_action(['enabled' => true])['status'] === 'failed' && get_option('wp_attachment_pages_enabled') === '0', 'turning them on is refused unless it is an undo');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'no'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['attachmentPages'] === true, 'the capability is reported');

// Leave WordPress as installed: media pages off.
update_option('wp_attachment_pages_enabled', '0');
exit($GLOBALS['fails'] ? 1 : 0);
