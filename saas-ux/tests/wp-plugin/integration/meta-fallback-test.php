<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.32: a page with no meta description gets one made from its own words.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-mf', 'type' => 'set_meta_fallback', 'payload' => $payload]]]));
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
function description($head) {
  return preg_match('/<meta name="description" content="([^"]*)">/', $head, $m) ? html_entity_decode($m[1], ENT_QUOTES, 'UTF-8') : null;
}

delete_option('getsafe360_meta_fallback');
$long = 'Natural medicine therapies can support your health every day. ' . str_repeat('They work with the body, not against it, and many people use them alongside regular care. ', 6);
$a = wp_insert_post(['post_title' => 'Long page', 'post_content' => '<p>' . $long . '</p>', 'post_status' => 'publish', 'post_type' => 'page']);
$b = wp_insert_post(['post_title' => 'Excerpt page', 'post_content' => 'Body text that is long enough to be used if the excerpt was not there at all.', 'post_excerpt' => 'A hand-written excerpt that clearly says what this page is about for visitors.', 'post_status' => 'publish', 'post_type' => 'page']);
$c = wp_insert_post(['post_title' => 'Tiny page', 'post_content' => 'Too short.', 'post_status' => 'publish', 'post_type' => 'page']);
$d = wp_insert_post(['post_title' => 'Shortcode page', 'post_content' => '[et_pb_section][et_pb_text admin_label="Text"]Words hidden in a page builder with a long enough sentence to count as a real description of this page.[/et_pb_text][/et_pb_section]', 'post_status' => 'publish', 'post_type' => 'page']);

// --- Off ---
check(description(head_for(['page_id' => $a])) === null, 'nothing is added while the setting is off');

// --- On ---
$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_meta_fallback'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
$text = description(head_for(['page_id' => $a]));
check($text !== null && mb_strlen($text) >= 50 && mb_strlen($text) <= 156 && strpos($text, 'Natural medicine') === 0, 'a long page gets a description from its first words, within 155 characters');
check($text !== null && (preg_match('/[.!?]$/', $text) || substr($text, -3) === '…' || substr($text, -1) === '…'), 'it ends at a sentence or with an ellipsis, not mid-word');
check(description(head_for(['page_id' => $b])) === 'A hand-written excerpt that clearly says what this page is about for visitors.', 'the excerpt is used when there is one');
check(description(head_for(['page_id' => $c])) === null, 'a page with too little text gets none');
$sc = description(head_for(['page_id' => $d]));
check($sc !== null && strpos($sc, '[') === false && strpos($sc, 'Words hidden') === 0, 'shortcodes of a builder that is off are left out of the description');
check(description(head_for(['page_id' => $a], '<meta name="description" content="Mine">')) === 'Mine' && substr_count(head_for(['page_id' => $a], '<meta name="description" content="Mine">'), 'name="description"') === 1, 'an existing description is never replaced or doubled');

// Tagline on the home page.
update_option('blogdescription', 'Natural therapies and holistic care for the whole family in one place');
update_option('show_on_front', 'posts');
$q = new WP_Query(); $q->query([]);
$GLOBALS['wp_query'] = $q; $GLOBALS['wp_the_query'] = $q;
$home = description(gs_head(''));
check($home !== null && strpos($home, 'Natural therapies') === 0, 'the home page uses the tagline');

// A category with a description.
$cat = wp_insert_term('Described category zz', 'category', ['description' => 'Everything we have written about herbal remedies, tinctures and safe daily use.']);
$GLOBALS['wp_query'] = new WP_Query(); $GLOBALS['wp_query']->query(['cat' => $cat['term_id']]);
$GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
check(description(gs_head('')) === 'Everything we have written about herbal remedies, tinctures and safe daily use.', 'a category page uses its description');

// --- Undo, skip, refusals ---
check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_meta_fallback'), 'undo switches it off');
check(description(head_for(['page_id' => $a])) === null, 'and pages are left without a description again');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(array_key_exists('metaFallback', rest_do_request($req)->get_data()['capabilities']), 'the capability is reported');

delete_option('getsafe360_meta_fallback');
exit($GLOBALS['fails'] ? 1 : 0);
