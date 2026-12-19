<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.40: category, tag, author and blog pages get breadcrumbs and a CollectionPage / ProfilePage.

require_once __DIR__ . '/helpers.php';

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

function head_for_query($args) {
  $q = new WP_Query();
  $q->query($args);
  $GLOBALS['wp_query'] = $q;
  $GLOBALS['wp_the_query'] = $q;
  return gs_wp_head();
}
function schema_nodes($head) {
  $nodes = [];
  if (!preg_match('/<!-- GetSafe 360 AI: page schema -->\s*<script type="application\/ld\+json">(.*?)<\/script>/s', $head, $m)) return $nodes;
  $data = json_decode($m[1], true);
  foreach ($data['@graph'] ?? [] as $node) $nodes[$node['@type']] = $node;
  return $nodes;
}

update_option('blog_public', '1');
foreach (['getsafe360_page_schema', 'getsafe360_thin_terms', 'getsafe360_archive_noindex'] as $o) delete_option($o);
$show = [get_option('show_on_front'), get_option('page_for_posts'), get_option('page_on_front')];

$author = wp_insert_user(['user_login' => 'arch-author', 'user_pass' => wp_generate_password(), 'display_name' => 'Grace Writer', 'role' => 'author', 'description' => 'Writes about <b>gardens</b>.']);
$loginish = wp_insert_user(['user_login' => 'plain-login', 'user_pass' => wp_generate_password(), 'display_name' => 'plain-login', 'role' => 'author']);
$parent = wp_insert_term('Gardening', 'category', ['description' => 'Everything about <em>gardens</em>.']);
$child = wp_insert_term('Roses', 'category', ['parent' => $parent['term_id'], 'description' => 'Rose care.']);
for ($i = 1; $i <= 3; $i++) wp_insert_post(['post_title' => "Rose post $i", 'post_content' => 'x', 'post_status' => 'publish', 'post_author' => $author, 'post_category' => [$child['term_id']], 'tags_input' => ['thorns']]);
$lonely = wp_insert_term('Lonely', 'category');
wp_insert_post(['post_title' => 'Alone', 'post_content' => 'x', 'post_status' => 'publish', 'post_author' => $author, 'post_category' => [$lonely['term_id']]]);
wp_insert_post(['post_title' => 'Login post', 'post_content' => 'x', 'post_status' => 'publish', 'post_author' => $loginish]);
clean_term_cache([$child['term_id'], $lonely['term_id'], $parent['term_id']], 'category');

// --- Off by default ---
check(!schema_nodes(head_for_query(['cat' => $child['term_id']])), 'no list-page markup while page schema is off');
update_option('getsafe360_page_schema', 1);

// --- A category: breadcrumbs through its parent, and a CollectionPage ---
$nodes = schema_nodes(head_for_query(['cat' => $child['term_id']]));
$names = array_column($nodes['BreadcrumbList']['itemListElement'] ?? [], 'name');
check($names === [get_bloginfo('name'), 'Gardening', 'Roses'], 'breadcrumbs: Home > Gardening > Roses');
check(($nodes['CollectionPage']['name'] ?? '') === 'Roses' && ($nodes['CollectionPage']['url'] ?? '') === get_term_link((int) $child['term_id'], 'category'), 'a CollectionPage for the category');
check(($nodes['CollectionPage']['description'] ?? '') === 'Rose care.', 'the term description is used');
$parent_nodes = schema_nodes(head_for_query(['cat' => $parent['term_id']]));
check(($parent_nodes['CollectionPage']['description'] ?? '') === 'Everything about gardens.', 'markup in a description is stripped');

// --- A tag ---
$tag = get_term_by('name', 'thorns', 'post_tag');
$nodes = schema_nodes(head_for_query(['tag_id' => $tag->term_id]));
check(count($nodes['BreadcrumbList']['itemListElement'] ?? []) === 2 && ($nodes['CollectionPage']['name'] ?? '') === 'thorns', 'a tag page: Home > thorns');

// --- An author: ProfilePage with a Person; a login name is never published ---
$nodes = schema_nodes(head_for_query(['author' => $author]));
check(($nodes['ProfilePage']['mainEntity']['name'] ?? '') === 'Grace Writer' && ($nodes['ProfilePage']['mainEntity']['description'] ?? '') === 'Writes about gardens.', 'an author page: ProfilePage with the author as a Person');
check(!schema_nodes(head_for_query(['author' => $loginish])), 'an author known only by login gets nothing');

// --- Pages that must not carry it ---
check(!schema_nodes(head_for_query(['cat' => $child['term_id'], 'paged' => 2])), 'later pages of a list get nothing');
check(!schema_nodes(head_for_query(['s' => 'rose'])), 'search results get nothing');
check(!schema_nodes(head_for_query(['year' => (int) gmdate('Y')])), 'date archives get nothing');
update_option('getsafe360_thin_terms', 1);
check(!schema_nodes(head_for_query(['cat' => $lonely['term_id']])), 'a thin category that is asked to stay out of search results gets nothing');
check(!empty(schema_nodes(head_for_query(['cat' => $child['term_id']]))), 'a category with enough posts still does');
delete_option('getsafe360_thin_terms');
update_option('getsafe360_archive_noindex', 1);
check(!empty(schema_nodes(head_for_query(['author' => $author]))), 'with several authors the author page is indexable and keeps its markup');
$only = function ($users, $query) use ($author) { return !empty($query->query_vars['has_published_posts']) ? [$author] : $users; };
add_filter('users_pre_query', $only, 10, 2);
check(!schema_nodes(head_for_query(['author' => $author])), 'a single-author page that is asked to stay out of search results gets nothing');
remove_filter('users_pre_query', $only, 10);
delete_option('getsafe360_archive_noindex');

// --- Types the page already declares stay ---
$declared = function () { echo '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"CollectionPage","name":"Theirs"}]}</script>' . "\n"; };
add_action('wp_head', $declared, 5);
$nodes = schema_nodes(head_for_query(['cat' => $child['term_id']]));
remove_action('wp_head', $declared, 5);
check(!isset($nodes['CollectionPage']) && isset($nodes['BreadcrumbList']), 'a declared CollectionPage is kept, only the breadcrumbs are added');

// --- The blog page ---
$blog = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Journal', 'post_name' => 'journal-arch', 'post_content' => 'x']);
$front = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Welcome', 'post_name' => 'welcome-arch', 'post_content' => 'x']);
update_option('show_on_front', 'page');
update_option('page_for_posts', $blog);
update_option('page_on_front', $front);
$nodes = schema_nodes(head_for_query(['page_id' => $blog]));
check(($nodes['CollectionPage']['name'] ?? '') === 'Journal' && count($nodes['BreadcrumbList']['itemListElement'] ?? []) === 2, 'the blog page: breadcrumbs and a CollectionPage');
check(!schema_nodes(head_for_query(['page_id' => $front])), 'the front page is left to the site markup');

update_option('show_on_front', $show[0] ?: 'posts');
update_option('page_for_posts', (int) $show[1]);
update_option('page_on_front', (int) $show[2]);
delete_option('getsafe360_page_schema');
exit($GLOBALS['fails'] ? 1 : 0);
