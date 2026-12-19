<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.43: a page that links language versions without an x-default gets one.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-hd', 'type' => 'set_hreflang_default', 'payload' => $payload]]]));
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
function defaults($head) {
  preg_match_all('/<link rel="alternate" hreflang="x-default" href="([^"]*)">/i', $head, $m);
  return $m[1];
}
$alts = '<link rel="alternate" hreflang="de-DE" href="https://x.test/de/"><link rel="alternate" hreflang="en" href="https://x.test/en/"><link rel="alternate" hreflang="fr" href="https://x.test/fr/">';

delete_option('getsafe360_hreflang_default');
$GLOBALS['lang'] = '';
add_filter('pre_option_WPLANG', function () { return $GLOBALS['lang']; });
$a = wp_insert_post(['post_title' => 'Plain page', 'post_content' => 'Text.', 'post_status' => 'publish', 'post_type' => 'page']);

$GLOBALS['lang'] = '';
check(defaults(head_for(['page_id' => $a], $alts)) === [], 'nothing is added while the setting is off');

$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_hreflang_default'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
check(defaults(head_for(['page_id' => $a], $alts)) === ['https://x.test/en/'], 'x-default points at the version in the site language (en_US matches en)');
$GLOBALS['lang'] = 'de_DE';
check(defaults(head_for(['page_id' => $a], $alts)) === ['https://x.test/de/'], 'an exact regional match wins (de_DE)');
$GLOBALS['lang'] = 'es_ES';
check(defaults(head_for(['page_id' => $a], $alts)) === [], 'no clear match: nothing is added');
$GLOBALS['lang'] = '';
check(defaults(head_for(['page_id' => $a], $alts . '<link rel="alternate" hreflang="x-default" href="https://x.test/">')) === ['https://x.test/'], 'an existing x-default is never replaced or doubled');
check(defaults(head_for(['page_id' => $a])) === [], 'a page without language versions gets nothing');
check(defaults(head_for(['page_id' => $a], '<link rel="alternate" hreflang="en-GB" href="https://x.test/gb/"><link rel="alternate" hreflang="de" href="https://x.test/de/">')) === ['https://x.test/gb/'], 'a single regional version of the site language is used');
check(defaults(head_for(['page_id' => $a], '<link rel="alternate" hreflang="en-GB" href="https://x.test/gb/"><link rel="alternate" hreflang="en-AU" href="https://x.test/au/">')) === [], 'two regional versions and no exact match: nothing is added');

check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_hreflang_default'), 'undo switches it off');
check(defaults(head_for(['page_id' => $a], $alts)) === [], 'and pages are left as they were');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(array_key_exists('hreflangDefault', rest_do_request($req)->get_data()['capabilities']), 'the capability is reported');

delete_option('getsafe360_hreflang_default');
exit($GLOBALS['fails'] ? 1 : 0);
