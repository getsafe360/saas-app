<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.15: schema.org markup for posts and pages (and breadcrumbs), built per page as it renders, with undo.

require_once __DIR__ . '/helpers.php';
$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
delete_option('getsafe360_social_tags');
delete_option('getsafe360_page_schema');
delete_option('getsafe360_schema');
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-schema', 'type' => 'set_page_schema', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function head_for($post_id, $before = '') {
  $GLOBALS['wp_query'] = new WP_Query(['p' => $post_id, 'post_type' => 'any']);
  $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
  $GLOBALS['wp_query']->the_post();
  if ($before !== '') { $hook = function () use ($before) { echo $before; }; add_action('wp_head', $hook, 5); }
  ob_start();
  do_action('wp_head');
  $head = gs_head(ob_get_clean());
  if ($before !== '') remove_action('wp_head', $hook, 5);
  return $head;
}
/** The nodes of every JSON-LD script the plugin added, by @type. */
function schema_nodes($head) {
  $nodes = [];
  if (!preg_match('/<!-- GetSafe 360 AI: page schema -->\s*<script type="application\/ld\+json">(.*?)<\/script>/s', $head, $m)) return $nodes;
  $data = json_decode($m[1], true);
  foreach ($data['@graph'] ?? [] as $node) $nodes[$node['@type']] = $node;
  return $nodes;
}

$author = wp_insert_user(['user_login' => 'schema-author', 'user_pass' => wp_generate_password(), 'display_name' => 'Ada Author', 'role' => 'author']);
$cat_parent = wp_insert_term('News', 'category');
$cat_child = wp_insert_term('Local', 'category', ['parent' => $cat_parent['term_id']]);
$post = wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Opening hours </script><script>alert(1)</script>', 'post_name' => 'opening-hours', 'post_content' => 'We are open on weekdays. Come by.', 'post_excerpt' => 'When we are open.', 'post_author' => $author, 'post_category' => [$cat_child['term_id']]]);
$parent = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Services', 'post_name' => 'services-schema', 'post_content' => 'What we do.']);
$child = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Registration', 'post_name' => 'registration-schema', 'post_parent' => $parent, 'post_content' => 'We register your car in Berlin. Fast and reliable.']);

// --- Off by default ---
check(strpos(head_for($child), 'page schema') === false, 'no page schema before the fix');

$on = run_action(['enabled' => true]);
check($on['status'] === 'applied', 'page schema switched on');
check($on['rollback']['payload'] === ['enabled' => false], 'the inverse switches it off');

// --- A child page: breadcrumbs through its parent, and WebPage details ---
$nodes = schema_nodes(head_for($child));
check(isset($nodes['BreadcrumbList']) && count($nodes['BreadcrumbList']['itemListElement']) === 3, 'breadcrumbs: Home > Services > Registration');
$names = array_column($nodes['BreadcrumbList']['itemListElement'] ?? [], 'name');
check($names === [get_bloginfo('name'), 'Services', 'Registration'], 'breadcrumb names come from the page tree');
check(($nodes['BreadcrumbList']['itemListElement'][2]['item'] ?? '') === get_permalink($child), 'the last crumb is this page');
check(isset($nodes['WebPage']) && $nodes['WebPage']['name'] === 'Registration' && $nodes['WebPage']['url'] === get_permalink($child), 'a WebPage for the page');
check(!empty($nodes['WebPage']['datePublished']) && !empty($nodes['WebPage']['dateModified']), 'the WebPage carries its dates');
check(!isset($nodes['BlogPosting']), 'no article markup on a page');

// --- A post: article details, author, category breadcrumbs ---
$head = head_for($post);
$nodes = schema_nodes($head);
check(isset($nodes['BlogPosting']), 'a BlogPosting for the post');
check(($nodes['BlogPosting']['author']['name'] ?? '') === 'Ada Author', 'the author is the post author');
check(($nodes['BlogPosting']['description'] ?? '') === 'When we are open.', 'the description is the excerpt');
check(($nodes['BlogPosting']['mainEntityOfPage']['@id'] ?? '') === get_permalink($post), 'the article points at its own address');
$crumbs = array_column($nodes['BreadcrumbList']['itemListElement'] ?? [], 'name');
check(array_slice($crumbs, 1, 2) === ['News', 'Local'], 'a post is placed under its category chain');
check(strpos($head, '</script><script>alert(1)') === false, 'a title cannot break out of the script tag');
check(trim($nodes['BlogPosting']['headline'] ?? '') === 'Opening hours', 'markup in a title is stripped from the headline');

// --- Article details: picture fallbacks, section, keywords, word count ---
check(($nodes['BlogPosting']['articleSection'] ?? '') === 'Local' && ($nodes['BlogPosting']['wordCount'] ?? 0) === 7, 'section from the category and the word count of the text');
check(!isset($nodes['BlogPosting']['image']) && !isset($nodes['BlogPosting']['keywords']), 'no picture and no tags: nothing invented');
$rich_cat = wp_insert_term('Recipes ' . wp_generate_password(4, false), 'category');
$rich = wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Rich article', 'post_name' => 'rich-article', 'post_content' => '<p>One two three four five.</p><img src="/wp-content/uploads/pic.png" alt="">', 'post_category' => [$rich_cat['term_id']], 'tags_input' => ['gamma', 'alpha', 'beta']]);
$article = schema_nodes(head_for($rich))['BlogPosting'] ?? [];
check(($article['image'] ?? []) === [home_url('/wp-content/uploads/pic.png')], 'the first picture in the text is the fallback image');
check(($article['keywords'] ?? '') === 'alpha, beta, gamma', 'tags become keywords');
check(($article['wordCount'] ?? 0) === 5, 'the word count ignores markup');
check(($article['articleSection'] ?? '') === get_term($rich_cat['term_id'])->name, 'the category is the section');
$data = wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Data picture', 'post_name' => 'data-picture', 'post_content' => '<img src="data:image/png;base64,AAAA"> Text here.']);
check(!isset((schema_nodes(head_for($data))['BlogPosting'] ?? [])['image']), 'an inline data picture is never used');
$att = wp_insert_attachment(['post_mime_type' => 'image/png', 'post_title' => 'x', 'post_status' => 'inherit'], false, $rich);
update_post_meta($att, '_wp_attached_file', 'featured.png');
set_post_thumbnail($rich, $att);
$article = schema_nodes(head_for($rich))['BlogPosting'] ?? [];
check(strpos($article['image'][0] ?? '', 'featured.png') !== false, 'the featured image comes first');

// --- YouTube videos ---
$video = wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Herbal tea basics', 'post_name' => 'herbal-tea-video', 'post_excerpt' => 'How to brew herbal tea at home.',
  'post_content' => "<!-- wp:embed {\"url\":\"https://www.youtube.com/watch?v=dQw4w9WgXcQ\",\"providerNameSlug\":\"youtube\"} -->\n<figure class=\"wp-block-embed\"><div class=\"wp-block-embed__wrapper\">\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n</div></figure>\n<!-- /wp:embed -->\n<iframe src=\"https://www.youtube-nocookie.com/embed/9bZkp7q19f0\"></iframe> https://youtu.be/dQw4w9WgXcQ"]);
$head = head_for($video);
preg_match('/<!-- GetSafe 360 AI: page schema -->\s*<script type="application\/ld\+json">(.*?)<\/script>/s', $head, $m);
$videos = array_values(array_filter(json_decode($m[1] ?? '{}', true)['@graph'] ?? [], function ($n) { return $n['@type'] === 'VideoObject'; }));
check(count($videos) === 2, 'two different YouTube videos give two VideoObjects (the repeat of one is ignored)');
check(($videos[0]['embedUrl'] ?? '') === 'https://www.youtube.com/embed/dQw4w9WgXcQ' && ($videos[0]['thumbnailUrl'][0] ?? '') === 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', 'the embed and thumbnail addresses follow from the video id');
check(($videos[1]['embedUrl'] ?? '') === 'https://www.youtube.com/embed/9bZkp7q19f0', 'a privacy-enhanced iframe is found too');
check(!empty($videos[0]['uploadDate']) && ($videos[0]['description'] ?? '') === 'How to brew herbal tea at home.' && strpos($videos[0]['name'] ?? '', 'Herbal tea basics') === 0, 'name, description and date come from the page');
$one = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Watch', 'post_name' => 'watch-one', 'post_content' => 'Here is the talk: https://www.youtube.com/shorts/abcdefghijk and more words so the page has enough text.']);
$nodes = schema_nodes(head_for($one));
check(($nodes['VideoObject']['name'] ?? '') === 'Watch' && ($nodes['VideoObject']['embedUrl'] ?? '') === 'https://www.youtube.com/embed/abcdefghijk', 'one video uses the page title as its name');
$none = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'No video', 'post_name' => 'no-video', 'post_content' => 'A link to https://example.com/watch?v=dQw4w9WgXcQ and https://www.youtube.com/watch?v=tooShort only.']);
check(!isset(schema_nodes(head_for($none))['VideoObject']), 'other sites and ids that are not 11 characters give no video');
$declared = '<script type="application/ld+json">{"@type":"VideoObject","name":"Theirs"}</script>' . "\n";
check(!isset(schema_nodes(head_for($video, $declared))['VideoObject']), 'a page that already declares a video gets none from the connector');

// --- Nothing is added twice ---
$existing = '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BlogPosting","headline":"Theirs"},{"@type":"BreadcrumbList","itemListElement":[]}]}</script>' . "\n";
$head = head_for($post, $existing);
check(strpos($head, 'GetSafe 360 AI: page schema') === false, 'a page that already declares an article and breadcrumbs gets nothing from the connector');
$partial = '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Theirs"}</script>' . "\n";
$nodes = schema_nodes(head_for($post, $partial));
check(!isset($nodes['BlogPosting']) && isset($nodes['BreadcrumbList']), 'only the missing type is added (the breadcrumbs)');

// --- Pages that get nothing ---
$front = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Home', 'post_content' => 'Welcome.']);
update_option('show_on_front', 'page');
update_option('page_on_front', $front);
$GLOBALS['wp_query'] = new WP_Query(['page_id' => $front]);
$GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
$GLOBALS['wp_query']->the_post();
ob_start(); do_action('wp_head'); $front_head = gs_head(ob_get_clean());
check(strpos($front_head, 'GetSafe 360 AI: page schema') === false, 'the front page is left to the home-page schema');
update_option('show_on_front', 'posts');
delete_option('page_on_front');
$locked = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Private area', 'post_password' => 'secret', 'post_content' => 'Hidden.']);
check(strpos(head_for($locked), 'GetSafe 360 AI: page schema') === false, 'a password-protected page gets nothing');

// --- The dashboard learns about it ---
$req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
$req->set_header('X-API-Key', $GLOBALS['key']);
$seo = rest_do_request($req)->get_data()['seo'];
check($seo['pageSchema'] === true && $seo['woocommerce'] === false, 'pull reports page schema on and no WooCommerce');
$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['pageSchema'] === true, 'the capability is reported');

// --- Bad input and undo ---
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a non-boolean is refused');
$off = run_action($on['rollback']['payload']);
check($off['status'] === 'applied' && !get_option('getsafe360_page_schema'), 'undo switches it off');
check(strpos(head_for($child), 'GetSafe 360 AI: page schema') === false, 'no markup after undo');

// --- An SEO plugin writes its own: the connector stays out ---
define('WPSEO_VERSION', '99');
$skipped = run_action(['enabled' => true]);
check($skipped['status'] === 'skipped' && !get_option('getsafe360_page_schema'), 'with an SEO plugin active the fix is skipped and nothing is changed');

exit($GLOBALS['fails'] ? 1 : 0);
