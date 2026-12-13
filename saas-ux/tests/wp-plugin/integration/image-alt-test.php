<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.17: alt text of Media library images, set by address, never overwriting, with undo.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-alt', 'type' => 'set_image_alt', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function make_image($name, $mime = 'image/jpeg') {
  $uploads = wp_upload_dir();
  $id = wp_insert_attachment(['post_mime_type' => $mime, 'post_title' => $name, 'post_status' => 'inherit', 'guid' => $uploads['baseurl'] . '/' . $name], $uploads['basedir'] . '/' . $name);
  update_post_meta($id, '_wp_attached_file', $name);
  return $id;
}

$uploads = wp_upload_dir();
$img = make_image('loaf-test.jpg');
$url = $uploads['baseurl'] . '/loaf-test.jpg';
$pdf = make_image('menu-test.pdf', 'application/pdf');

check(get_post_meta($img, '_wp_attachment_image_alt', true) === '', 'no description before the fix');

// --- Set ---
$r = run_action(['url' => $url, 'alt' => 'Fresh rye loaves on a wooden rack']);
check($r['status'] === 'applied', 'a description is saved for the image at that address');
check(get_post_meta($img, '_wp_attachment_image_alt', true) === 'Fresh rye loaves on a wooden rack', 'it is stored as the Media library alt text');
check($r['rollback']['payload']['attachmentId'] === $img && $r['rollback']['payload']['alt'] === null, 'the undo names the attachment and has no previous text');

// --- Undo ---
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && get_post_meta($img, '_wp_attachment_image_alt', true) === '', 'undo removes the description');

// --- A resized address finds the same attachment ---
$r = run_action(['url' => $uploads['baseurl'] . '/loaf-test-300x200.jpg', 'alt' => 'Fresh rye loaves on a wooden rack']);
check($r['status'] === 'applied' && get_post_meta($img, '_wp_attachment_image_alt', true) !== '', 'a resized address resolves to the original image');
run_action($r['rollback']['payload']);

// --- Never overwrites ---
update_post_meta($img, '_wp_attachment_image_alt', 'Written by the owner');
$r = run_action(['url' => $url, 'alt' => 'Something else entirely']);
check($r['status'] === 'skipped' && get_post_meta($img, '_wp_attachment_image_alt', true) === 'Written by the owner', 'existing text is never overwritten');
check(run_action(['attachmentId' => $img, 'alt' => null, 'restore' => true])['status'] === 'applied' && get_post_meta($img, '_wp_attachment_image_alt', true) === '', 'only an undo can clear existing text');

// --- Undo puts back previous text ---
update_post_meta($img, '_wp_attachment_image_alt', 'Old text');
$back = run_action(['attachmentId' => $img, 'alt' => 'Old text', 'restore' => true]);
check($back['status'] === 'applied' && get_post_meta($img, '_wp_attachment_image_alt', true) === 'Old text', 'an undo restores previous text');
delete_post_meta($img, '_wp_attachment_image_alt');

// --- Refusals ---
check(run_action(['url' => 'https://elsewhere.example/loaf-test.jpg', 'alt' => 'Some text here'])['status'] === 'failed', 'an address on another site is refused');
check(run_action(['url' => $uploads['baseurl'] . '/missing.jpg', 'alt' => 'Some text here'])['status'] === 'failed', 'an unknown image is refused');
check(run_action(['url' => $uploads['baseurl'] . '/menu-test.pdf', 'alt' => 'Some text here'])['status'] === 'failed', 'an attachment that is not an image is refused');
check(run_action(['url' => $url, 'alt' => ''])['status'] === 'failed', 'an empty description is refused');
check(run_action(['url' => $url, 'alt' => str_repeat('a', 201)])['status'] === 'failed', 'a description over 200 characters is refused');
check(run_action(['url' => $url])['status'] === 'failed', 'a request without a description is refused');
$r = run_action(['url' => $url, 'alt' => 'Loaf <script>alert(1)</script> on a rack']);
check($r['status'] === 'applied' && strpos(get_post_meta($img, '_wp_attachment_image_alt', true), '<') === false, 'markup is stripped from the stored text');
run_action($r['rollback']['payload']);
check(get_post_meta($img, '_wp_attachment_image_alt', true) === '', 'nothing was left behind by the checks');

// --- Capability ---
$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['imageAlt'] === true, 'the capability is reported');

exit($GLOBALS['fails'] ? 1 : 0);
