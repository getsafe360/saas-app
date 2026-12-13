<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.15: the designed share card is added to the Media Library, used for og:image, replaced and undone.

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
delete_option('getsafe360_social_tags');
delete_option('getsafe360_share_image');
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-card', 'type' => 'set_social_tags', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function card($width = 1200, $height = 630, $format = 'png') {
  $image = imagecreatetruecolor($width, $height);
  imagefill($image, 0, 0, imagecolorallocate($image, 29, 78, 216));
  ob_start();
  $format === 'jpeg' ? imagejpeg($image, null, 80) : imagepng($image);
  return ob_get_clean();
}
function card_payload($bytes) {
  return ['enabled' => true, 'shareImage' => ['data' => base64_encode($bytes), 'mime' => 'image/png']];
}
function cards() {
  return get_posts(['post_type' => 'attachment', 'post_status' => 'any', 'meta_key' => '_getsafe360_share_card', 'fields' => 'ids', 'posts_per_page' => -1]);
}
function head_for($post_id) {
  $GLOBALS['wp_query'] = new WP_Query(['page_id' => $post_id]);
  $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
  $GLOBALS['wp_query']->the_post();
  ob_start();
  do_action('wp_head');
  return ob_get_clean();
}

$page = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Kontakt', 'post_name' => 'kontakt-card', 'post_content' => 'Schreiben Sie uns.', 'post_excerpt' => 'So erreichen Sie uns.']);

// --- Rejected images change nothing ---
$before = count(cards());
foreach ([
  'a wrong size' => card(800, 400),
  'not an image' => 'GIF is not what this is',
] as $label => $bytes) {
  $r = run_action(card_payload($bytes));
  check($r['status'] === 'failed', "$label is refused");
}
$r = run_action(['enabled' => true, 'shareImage' => ['data' => '%%%not-base64%%%', 'mime' => 'image/png']]);
check($r['status'] === 'failed', 'invalid base64 is refused');
$r = run_action(card_payload(str_repeat('A', 700000)));
check($r['status'] === 'failed', 'an image over 600 KB is refused');
check(count(cards()) === $before && !get_option('getsafe360_social_tags'), 'a refused image adds nothing and leaves the tags as they were');

// --- A valid card ---
$applied = run_action(card_payload(card()));
check($applied['status'] === 'applied', 'the card is applied');
check(count(cards()) === 1, 'the card is in the Media Library');
$id = (int) get_option('getsafe360_share_image');
$url = wp_get_attachment_url($id);
check($id > 0 && $url && file_exists(get_attached_file($id)), 'the card file exists and is stored as an attachment');
check($applied['state']['shareImage'] === true, 'the result says a card is installed');
check($applied['rollback']['payload'] === ['enabled' => false, 'shareImage' => null], 'the inverse removes the card and the tags');

$head = head_for($page);
check(strpos($head, '<meta property="og:image" content="' . esc_url($url) . '">') !== false, 'og:image is the card');
check(strpos($head, '<meta property="og:image:width" content="1200">') !== false && strpos($head, '<meta property="og:image:height" content="630">') !== false, 'the card declares its size');
check(strpos($head, '<meta name="twitter:card" content="summary_large_image">') !== false, 'large X card');

// A page's own featured image still wins.
$thumb = wp_insert_attachment(['post_mime_type' => 'image/png', 'post_title' => 'Featured', 'post_status' => 'inherit'], wp_upload_bits('featured.png', null, card(1200, 630))['file'], $page);
set_post_thumbnail($page, $thumb);
$head = head_for($page);
check(strpos($head, esc_url($url)) === false && strpos($head, 'featured') !== false, 'a featured image is used before the card');
delete_post_thumbnail($page);
wp_delete_attachment($thumb, true);

// --- The dashboard learns about it ---
$req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
$req->set_header('X-API-Key', $GLOBALS['key']);
$seo = rest_do_request($req)->get_data()['seo'];
check($seo['shareImage'] === true && isset($seo['brand']['name']) && array_key_exists('logo', $seo['brand']), 'pull reports the card and the brand data');

// --- A second card replaces the first ---
$second = run_action(card_payload(card(1200, 630, 'png') . ''));
$new_id = (int) get_option('getsafe360_share_image');
check($second['status'] === 'applied' && count(cards()) === 1 && $new_id !== $id, 'a second card replaces the first');
check(get_post($id) === null, 'the replaced card is deleted');

// --- Undo removes the card and leaves nothing behind ---
$undone = run_action($second['rollback']['payload']);
check($undone['status'] === 'applied', 'undo is applied');
check(cards() === [] && !get_option('getsafe360_share_image'), 'undo removes the card from the Media Library');
// The tags were already on before the second card, so undoing it keeps them on: undo restores the state before the action.
check((bool) get_option('getsafe360_social_tags') === true, 'undo restores the tags to how they were before the action');
check(strpos(head_for($page), 'og:image') === false, 'no og:image after undo (the site has no logo)');

// A card the plugin did not add is never deleted.
$foreign = wp_insert_attachment(['post_mime_type' => 'image/png', 'post_title' => 'Mine', 'post_status' => 'inherit'], wp_upload_bits('mine.png', null, card())['file']);
update_option('getsafe360_share_image', $foreign);
$r = run_action(['enabled' => false, 'shareImage' => null]);
check(get_post($foreign) !== null, 'an image without the plugin\'s mark is not deleted');
wp_delete_attachment($foreign, true);
delete_option('getsafe360_share_image');

// Leave a card installed: uninstall-test.php checks that deleting the plugin removes it.
run_action(card_payload(card()));
check(count(cards()) === 1, 'a card is left installed for the uninstall check');

exit($GLOBALS['fails'] ? 1 : 0);
