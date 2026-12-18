<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.31: tag and category pages with fewer than three posts ask search engines not to index them.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-thin', 'type' => 'set_thin_term_noindex', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function pull_seo() {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  return rest_do_request($req)->get_data()['seo'];
}
/** The robots filter as WordPress runs it on a tag archive. */
function robots_for_tag($slug) {
  $q = new WP_Query();
  $q->query(['tag' => $slug]);
  $GLOBALS['wp_query'] = $q;
  $GLOBALS['wp_the_query'] = $q;
  return apply_filters('wp_robots', ['max-image-preview' => 'large']);
}
function robots_for_cat($id) {
  $q = new WP_Query();
  $q->query(['cat' => $id]);
  $GLOBALS['wp_query'] = $q;
  $GLOBALS['wp_the_query'] = $q;
  return apply_filters('wp_robots', ['max-image-preview' => 'large']);
}

update_option('blog_public', '1');
delete_option('getsafe360_thin_terms');
$thin = wp_insert_term('Thin tag zz', 'post_tag');
$thick = wp_insert_term('Thick tag zz', 'post_tag');
$cat = wp_insert_term('Thin category zz', 'category');
foreach ([1, 2, 3] as $i) wp_insert_post(['post_title' => "Thick $i", 'post_content' => 'x', 'post_status' => 'publish', 'tags_input' => ['Thick tag zz']]);
wp_insert_post(['post_title' => 'Thin one', 'post_content' => 'x', 'post_status' => 'publish', 'tags_input' => ['Thin tag zz'], 'post_category' => [$cat['term_id']]]);
clean_term_cache([$thin['term_id'], $thick['term_id'], $cat['term_id']]);

// --- Off: nothing changes ---
check(empty(robots_for_tag('thin-tag-zz')['noindex']), 'a thin tag page stays indexable while the setting is off');
$s = pull_seo();
check($s['thinTermNoindex'] === false && $s['thinTerms']['count'] >= 2 && $s['thinTerms']['minPosts'] === 3 && in_array('Thin tag zz', $s['thinTerms']['examples'], true), 'the connector reports the thin pages');

// --- On ---
$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_thin_terms'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
$d = robots_for_tag('thin-tag-zz');
check(!empty($d['noindex']) && !empty($d['follow']) && !isset($d['max-image-preview']), 'a thin tag page is noindex, follow');
check(!empty(robots_for_cat($cat['term_id'])['noindex']), 'a thin category page is noindex');
check(empty(robots_for_tag('thick-tag-zz')['noindex']) && (robots_for_tag('thick-tag-zz')['max-image-preview'] ?? '') === 'large', 'a tag with three posts stays indexed');
$q = new WP_Query();
$q->query(['year' => (int) gmdate('Y')]);
$GLOBALS['wp_query'] = $q;
check(empty(apply_filters('wp_robots', [])['noindex']), 'other pages are not touched');

$args = apply_filters('wp_sitemaps_taxonomies_query_args', ['hide_empty' => true], 'post_tag');
check(in_array((int) $thin['term_id'], $args['exclude'], true) && !in_array((int) $thick['term_id'], $args['exclude'], true), 'thin tags leave the sitemap, the others stay');
check(!isset(apply_filters('wp_sitemaps_taxonomies_query_args', ['hide_empty' => true], 'product_cat')['exclude']), 'other taxonomies are not touched');

// A third post lifts it.
foreach ([1, 2] as $i) wp_insert_post(['post_title' => "Third $i", 'post_content' => 'x', 'post_status' => 'publish', 'tags_input' => ['Thin tag zz']]);
clean_term_cache([$thin['term_id']]);
check(empty(robots_for_tag('thin-tag-zz')['noindex']), 'a tag counts again once it has three posts');

// --- Undo, skip, refusals ---
check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_thin_terms'), 'undo switches it off');
check(empty(robots_for_cat($cat['term_id'])['noindex']), 'and the page is indexable again');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');
update_option('blog_public', '0');
check(run_action(['enabled' => true])['status'] === 'failed' && !get_option('getsafe360_thin_terms'), 'refused while the whole site is hidden from search engines');
update_option('blog_public', '1');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['thinTermNoindex'] === true, 'the capability is reported');

delete_option('getsafe360_thin_terms');
exit($GLOBALS['fails'] ? 1 : 0);
