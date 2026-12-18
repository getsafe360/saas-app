<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.28: date archives, and a single author's page, ask search engines not to index them.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-arch', 'type' => 'set_archive_noindex', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function pull_seo() {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  return rest_do_request($req)->get_data()['seo'];
}
/** Runs the robots filter as WordPress would on a query. */
function robots_for($args) {
  $q = new WP_Query();
  $q->query($args);
  $GLOBALS['wp_query'] = $q;
  return apply_filters('wp_robots', ['max-image-preview' => 'large']);
}

/** Runs the header filter as WordPress would on a query. */
function feed_headers_for($args) {
  $q = new WP_Query();
  $q->query($args + ['feed' => 'rss2']);
  $q->is_feed = true;
  $GLOBALS['wp_query'] = $q;
  return apply_filters('wp_headers', ['Content-Type' => 'application/rss+xml']);
}

// Earlier tests left other authors behind: say who the authors are, so this one does not depend on them.
$GLOBALS['authors'] = [1];
add_filter('users_pre_query', function ($users, $query) { return $query->query_vars['has_published_posts'] ? array_slice($GLOBALS['authors'], 0, $query->query_vars['number'] ?: 99) : $users; }, 10, 2);

update_option('blog_public', '1');
wp_insert_post(['post_title' => 'Archive test', 'post_content' => 'x', 'post_status' => 'publish', 'post_author' => 1]);
delete_option('getsafe360_archive_noindex');

// --- Off: nothing changes ---
check(empty(robots_for(['year' => (int) gmdate('Y')])['noindex']), 'a date archive stays indexable while the setting is off');
$s = pull_seo();
check($s['archiveNoindex'] === false && $s['postCount'] >= 1 && $s['singleAuthor'] === true, 'the connector reports the state');

// --- On ---
$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_archive_noindex'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
$d = robots_for(['year' => (int) gmdate('Y')]);
check(!empty($d['noindex']) && !empty($d['follow']) && !isset($d['max-image-preview']), 'a date archive is noindex, follow');
$a = robots_for(['author' => 1]);
check(!empty($a['noindex']), 'the only author’s page is noindex');
check(($sr = robots_for(['s' => 'hello'])) && ($sr['max-image-preview'] ?? '') === 'large', 'other pages are not touched');
check(empty(robots_for(['p' => 0, 'post_type' => 'post'])['noindex']), 'the blog index is not touched');
check(apply_filters('wp_sitemaps_add_provider', new stdClass(), 'users') === false, 'the author page leaves the sitemap');
check(apply_filters('wp_sitemaps_add_provider', 'keep', 'posts') === 'keep', 'other sitemaps stay');
$ch = feed_headers_for(['p' => 0]);
$ch2 = (function () { $q = new WP_Query(); $q->query(['s' => 'hello']); $q->is_feed = true; $GLOBALS['wp_query'] = $q; return apply_filters('wp_headers', []); })();
check(($ch2['X-Robots-Tag'] ?? '') === 'noindex', 'a search feed is noindex');
$cq = new WP_Query(); $cq->query(['p' => 0]); $cq->is_feed = true; $cq->is_comment_feed = true; $GLOBALS['wp_query'] = $cq;
check((apply_filters('wp_headers', [])['X-Robots-Tag'] ?? '') === 'noindex', 'a comment feed is noindex');
check(!isset(feed_headers_for(['post_type' => 'post'])['X-Robots-Tag']), 'the main post feed is not touched');

// --- Several authors: author pages stay indexed ---
$GLOBALS['authors'] = [1, 2];
check(empty(robots_for(['author' => 1])['noindex']), 'with several authors the author page stays indexed');
check(!empty(robots_for(['year' => (int) gmdate('Y')])['noindex']), 'date archives are still noindex');
check(apply_filters('wp_sitemaps_add_provider', 'keep', 'users') === 'keep', 'and the users sitemap stays');
check(pull_seo()['singleAuthor'] === false, 'the connector reports several authors');

// --- Undo, skip, refusals ---
check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_archive_noindex'), 'undo switches it off');
check(empty(robots_for(['year' => (int) gmdate('Y')])['noindex']), 'and archives are indexable again');
$cq->is_comment_feed = true; $GLOBALS['wp_query'] = $cq;
check(!isset(apply_filters('wp_headers', [])['X-Robots-Tag']), 'and comment feeds are indexable again');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

update_option('blog_public', '0');
check(run_action(['enabled' => true])['status'] === 'failed' && !get_option('getsafe360_archive_noindex'), 'refused while the whole site is hidden from search engines');
update_option('blog_public', '1');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['archiveNoindex'] === true, 'the capability is reported');

delete_option('getsafe360_archive_noindex');
exit($GLOBALS['fails'] ? 1 : 0);
