<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.44: a page that links no icon gets the site logo as its icon.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-fv', 'type' => 'set_favicon', 'payload' => $payload]]]));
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
function icons($head) {
  preg_match_all('/<link rel="icon" href="([^"]*)"[^>]*>/i', $head, $m);
  return $m[1];
}

delete_option('getsafe360_favicon');
$a = wp_insert_post(['post_title' => 'Plain page', 'post_content' => 'Text.', 'post_status' => 'publish', 'post_type' => 'page']);
$logo = wp_insert_attachment(['post_mime_type' => 'image/png', 'post_title' => 'logo', 'post_status' => 'inherit'], 'logo-test.png');
set_theme_mod('custom_logo', $logo);

check(icons(head_for(['page_id' => $a])) === [], 'nothing is added while the setting is off');

$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_favicon'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
$url = wp_get_attachment_url($logo);
check(icons(head_for(['page_id' => $a])) === [$url], 'a page without an icon gets the logo as its icon');
check(strpos(head_for(['page_id' => $a]), 'type="image/png"') !== false, 'with its image type');
check(icons(head_for(['page_id' => $a], '<link rel="icon" href="https://x.test/theirs.png">')) === ['https://x.test/theirs.png'], 'an icon the page already links is never replaced or doubled');
check(icons(head_for(['page_id' => $a], '<link rel="shortcut icon" href="/f.ico">')) === [], 'a shortcut icon counts as an icon');
check(icons(head_for(['page_id' => $a], '<link rel="apple-touch-icon" href="/t.png">')) === [], 'a touch icon counts as an icon');
remove_theme_mod('custom_logo');
check(icons(head_for(['page_id' => $a])) === [], 'a site without a logo gets nothing');
set_theme_mod('custom_logo', $logo);

check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_favicon'), 'undo switches it off');
check(icons(head_for(['page_id' => $a])) === [], 'and pages are left as they were');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(array_key_exists('favicon', rest_do_request($req)->get_data()['capabilities']), 'the capability is reported');

delete_option('getsafe360_favicon');
remove_theme_mod('custom_logo');
wp_delete_attachment($logo, true);
exit($GLOBALS['fails'] ? 1 : 0);
