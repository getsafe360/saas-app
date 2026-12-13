<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.24: a page without an H1 gets one with its title, hidden from sight; pages with an H1 are untouched; undo.

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
delete_option('getsafe360_h1_fallback');
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-h1', 'type' => 'set_h1_fallback', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function connector() {
  foreach ($GLOBALS['wp_filter']['template_redirect']->callbacks as $callbacks) {
    foreach ($callbacks as $cb) {
      if (is_array($cb['function']) && $cb['function'][0] instanceof GetSafe360_AI) return $cb['function'][0];
    }
  }
  return null;
}
function go($id) {
  $GLOBALS['wp_query'] = new WP_Query();
  $GLOBALS['wp_query']->query(['page_id' => $id]);
  $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
}
$whole = PHP_OUTPUT_HANDLER_START | PHP_OUTPUT_HANDLER_FINAL;

$page = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Price $1 & \\0 "list"', 'post_content' => 'x']);
$draft = wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Hidden draft', 'post_content' => 'x']);
$c = connector();
go($page);

$bare = '<html><head><title>T</title></head><body class="x"><div>No heading</div></body></html>';
$out = $c->add_missing_h1($bare, $whole);
check(strpos($out, '<body class="x"><h1 class="gs360-h1-fallback"') !== false, 'an H1 is added right after <body>');
check(strpos($out, '>Price $1 &#038;') !== false && strpos($out, '</h1><div>No heading</div>') !== false, 'with the page title as WordPress shows it, and $1 in a title is kept as written');
check(strpos($out, 'clip:rect(0,0,0,0)') !== false, 'hidden from sight, so the layout does not change');
check(substr_count($out, '<h1') === 1, 'exactly one H1');

check($c->add_missing_h1('<html><body><h1>Own</h1></body></html>', $whole) === '<html><body><h1>Own</h1></body></html>', 'a page with an H1 is untouched');
check(strpos($c->add_missing_h1('<html><body><script>var s = "<h1>x</h1>";</script><!-- <h1>c</h1> --><p>t</p></body></html>', $whole), 'gs360-h1-fallback') !== false, 'an H1 inside a script or comment does not count');
check($c->add_missing_h1($bare, PHP_OUTPUT_HANDLER_START) === $bare, 'a response sent in parts is left alone');
check($c->add_missing_h1('<div>fragment</div>', $whole) === '<div>fragment</div>', 'markup without <body> is left alone');

go($draft);
check($c->add_missing_h1($bare, $whole) === $bare, 'a draft gets no heading');

// Gating by the setting.
go($page);
$level = ob_get_level();
$c->start_h1_fallback_buffer();
check(ob_get_level() === $level, 'nothing is buffered while the setting is off');

$on = run_action(['enabled' => true]);
check($on['status'] === 'applied' && (bool) get_option('getsafe360_h1_fallback'), 'main headings switched on');
check($on['rollback']['payload'] === ['enabled' => false], 'the undo switches them off');
$undo = run_action($on['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_h1_fallback'), 'undo switches them off');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['h1Fallback'] === true, 'the capability is reported');

exit($GLOBALS['fails'] ? 1 : 0);
