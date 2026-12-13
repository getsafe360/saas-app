<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.21: canonical tags for pages that have none, never over a tag that is already there; undo switches it off.

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
delete_option('getsafe360_canonical');
update_option('show_on_front', 'posts');
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-canonical', 'type' => 'set_canonical', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function head_for($args) {
  $GLOBALS['wp_query'] = new WP_Query();
  $GLOBALS['wp_query']->query($args); // an empty query is the posts home
  $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
  ob_start();
  do_action('wp_head');
  return ob_get_clean();
}

$cat = wp_insert_term('Cakes', 'category');
$post = wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Birthday cake', 'post_content' => 'Sweet.', 'post_category' => [$cat['term_id']]]);

// --- Before: nothing added ---
check(strpos(head_for([]), 'GetSafe 360 AI: canonical') === false, 'nothing is added before the fix');

// --- On ---
$on = run_action(['enabled' => true]);
check($on['status'] === 'applied' && (bool) get_option('getsafe360_canonical'), 'canonical tags switched on');
check($on['rollback']['payload'] === ['enabled' => false], 'the undo switches them off');

$home = head_for([]);
check(strpos($home, '<link rel="canonical" href="' . esc_url(home_url('/')) . '" />') !== false, 'the home page gets its own address');
check(substr_count($home, 'rel="canonical"') === 1, 'one canonical tag on the home page');

$archive = head_for(['cat' => $cat['term_id']]);
check(strpos($archive, 'href="' . esc_url(get_term_link((int) $cat['term_id'], 'category')) . '"') !== false, 'a category page points to itself');

// Posts already get WordPress's own tag: never doubled.
$single = head_for(['p' => $post]);
check(substr_count($single, 'rel="canonical"') === 1, 'a post keeps the single tag WordPress prints');

// Another plugin's tag wins.
$other = function () { echo '<link rel="canonical" href="https://other.example/page/" />' . "\n"; };
add_action('wp_head', $other, 5);
$head = head_for([]);
check(substr_count($head, 'rel="canonical"') === 1 && strpos($head, 'other.example') !== false, 'a tag another plugin printed is kept, not duplicated');
remove_action('wp_head', $other, 5);

// Search and missing pages get none.
check(strpos(head_for(['s' => 'cake']), 'GetSafe 360 AI: canonical') === false, 'search results get no canonical tag');
check(strpos(head_for(['p' => 99999999]), 'GetSafe 360 AI: canonical') === false, 'a missing page gets no canonical tag');

// --- Refusals and undo ---
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');
$undo = run_action($on['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_canonical'), 'undo switches them off');
check(strpos(head_for([]), 'GetSafe 360 AI: canonical') === false, 'and the tag is gone');

// --- Capability and status ---
$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['canonical'] === true, 'the capability is reported');

exit($GLOBALS['fails'] ? 1 : 0);
