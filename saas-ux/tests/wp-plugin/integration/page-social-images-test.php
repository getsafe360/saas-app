<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.30: a social image per page for posts and pages without a featured image.

require_once __DIR__ . '/helpers.php';
$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run($type, $payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-pc', 'type' => $type, 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function images($ids, $width = 1200, $height = 630) {
  $out = [];
  foreach ($ids as $id) {
    $image = imagecreatetruecolor($width, $height);
    imagefill($image, 0, 0, imagecolorallocate($image, 29, 78, 216));
    ob_start();
    imagepng($image);
    $out[] = ['postId' => $id, 'image' => ['data' => base64_encode(ob_get_clean()), 'mime' => 'image/png']];
  }
  return $out;
}
function seo() {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  return rest_do_request($req)->get_data()['seo'];
}
function cards() {
  return get_posts(['post_type' => 'attachment', 'post_status' => 'any', 'meta_key' => '_getsafe360_page_card', 'fields' => 'ids', 'posts_per_page' => -1]);
}
function head_for($post_id) {
  $GLOBALS['wp_query'] = new WP_Query(['p' => $post_id, 'post_type' => ['post', 'page']]);
  $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
  $GLOBALS['wp_query']->the_post();
  return gs_wp_head();
}

delete_option('getsafe360_social_tags');
$a = wp_insert_post(['post_title' => 'Alpha card page', 'post_content' => 'x', 'post_status' => 'publish']);
$b = wp_insert_post(['post_title' => 'Beta card page', 'post_content' => 'x', 'post_status' => 'publish']);
$withThumb = wp_insert_post(['post_title' => 'Has a featured image', 'post_content' => 'x', 'post_status' => 'publish']);
$draft = wp_insert_post(['post_title' => 'Draft card page', 'post_content' => 'x', 'post_status' => 'draft']);
$protected = wp_insert_post(['post_title' => 'Protected card page', 'post_content' => 'x', 'post_status' => 'publish', 'post_password' => 'secret']);
$thumb = wp_insert_attachment(['post_mime_type' => 'image/png', 'post_title' => 'thumb', 'post_status' => 'inherit'], '/tmp/does-not-matter.png', $withThumb);
set_post_thumbnail($withThumb, $thumb);

// --- What the connector reports ---
$pc = seo()['pageCards'];
$ids = array_column($pc['candidates'], 'id');
check(in_array($a, $ids, true) && in_array($b, $ids, true), 'pages without a featured image are offered');
check(!in_array($withThumb, $ids, true) && !in_array($draft, $ids, true) && !in_array($protected, $ids, true), 'pages with a featured image, drafts and protected pages are not');
check(isset($pc['candidates'][0]['title'], $pc['candidates'][0]['url']) && $pc['count'] === 0, 'each candidate has a title and an address; no cards yet');

// --- Needs social tags ---
$r = run('set_page_social_images', ['images' => images([$a])]);
check($r['status'] === 'failed' && !cards(), 'refused while social sharing tags are off');
update_option('getsafe360_social_tags', 1);

// --- Rejected requests change nothing ---
check(run('set_page_social_images', ['images' => []])['status'] === 'failed', 'an empty list is refused');
check(run('set_page_social_images', ['images' => images([1, 2, 3, 4, 5, 6])])['status'] === 'failed', 'more than five at a time is refused');
$r = run('set_page_social_images', ['images' => images([$a], 800, 400)]);
check($r['status'] === 'failed' && !cards() && !get_post_meta($a, '_getsafe360_social_image', true), 'a wrong-size image is refused');
$r = run('set_page_social_images', ['images' => images([$withThumb, $draft, $protected, 999999])]);
check($r['status'] === 'failed' && !cards(), 'pages that are not eligible get nothing');

// --- Creating ---
$r = run('set_page_social_images', ['images' => images([$a, $b, $withThumb])]);
check($r['status'] === 'applied' && count(cards()) === 2, 'two cards are added; the page with a featured image is skipped');
check($r['rollback']['payload'] === ['remove' => [$a, $b]], 'the undo names exactly those pages');
check(!get_post_meta($withThumb, '_getsafe360_social_image', true), 'the page with a featured image is untouched');
$url = wp_get_attachment_url((int) get_post_meta($a, '_getsafe360_social_image', true));
$head = head_for($a);
check(strpos($head, '<meta property="og:image" content="' . esc_url($url) . '">') !== false, 'og:image is the page\'s own card');
check(strpos($head, '<meta property="og:image:width" content="1200">') !== false && strpos($head, '<meta property="og:image:height" content="630">') !== false, 'the card declares its size');
check(strpos(head_for($b), esc_url(wp_get_attachment_url((int) get_post_meta($b, '_getsafe360_social_image', true)))) !== false, 'each page has its own card');
check(!in_array($a, array_column(seo()['pageCards']['candidates'], 'id'), true) && seo()['pageCards']['count'] === 2, 'a page with a card is no longer offered; the count is reported');
check(run('set_page_social_images', ['images' => images([$a])])['status'] === 'failed', 'a page that has a card is not drawn again');

// --- Undo ---
$r = run('set_page_social_images', $r_payload = ['remove' => [$a]]);
check($r['status'] === 'applied' && count(cards()) === 1 && !get_post_meta($a, '_getsafe360_social_image', true), 'removing takes the card and its note away');
check(strpos(head_for($a), $url) === false, 'the page no longer uses it');
check(run('set_page_social_images', ['remove' => [$a]])['status'] === 'skipped', 'removing twice changes nothing');
check(run('set_page_social_images', ['remove' => [$withThumb, $thumb]])['status'] === 'skipped' && wp_get_attachment_url($thumb), 'removing never touches a page or file this plugin did not make');

// --- A deleted page takes its card with it ---
$card = (int) get_post_meta($b, '_getsafe360_social_image', true);
wp_delete_post($b, true);
check(!get_post($card) && !cards(), 'deleting a page deletes its card');

// Leave the site as the next test expects it.
delete_option('getsafe360_social_tags');
foreach (cards() as $card) wp_delete_attachment($card, true);

exit($GLOBALS['fails'] ? 1 : 0);
