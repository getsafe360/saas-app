<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.16: reviewed FAQ and local business blocks stored per page, printed in that page's head, with undo.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-jsonld', 'type' => 'set_page_jsonld', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function head_for($post_id) {
  $GLOBALS['wp_query'] = new WP_Query(['p' => $post_id, 'post_type' => 'any']);
  $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
  $GLOBALS['wp_query']->the_post();
  ob_start();
  do_action('wp_head');
  return ob_get_clean();
}
function blocks_in($head) {
  preg_match_all('/<!-- GetSafe 360 AI: page structured data -->\s*<script type="application\/ld\+json">(.*?)<\/script>/s', $head, $m);
  return array_map(function ($json) { return json_decode($json, true); }, $m[1]);
}

$faq = [
  '@context' => 'https://schema.org',
  '@type' => 'FAQPage',
  'mainEntity' => [
    ['@type' => 'Question', 'name' => 'Do you bake gluten free bread?', 'acceptedAnswer' => ['@type' => 'Answer', 'text' => 'Yes, every Friday. <script>alert(1)</script>']],
    ['@type' => 'Question', 'name' => 'Can I order a cake?', 'acceptedAnswer' => ['@type' => 'Answer', 'text' => 'Three days ahead.']],
  ],
];
$business = [
  '@context' => 'https://schema.org',
  '@type' => 'Bakery',
  'name' => 'Nordlicht Bakery',
  'url' => 'https://example.com/contact',
  'telephone' => '+49 221 123 456',
  'openingHours' => ['Mon-Fri 07:00-18:00'],
  'address' => ['@type' => 'PostalAddress', 'streetAddress' => 'Hauptstrasse 12', 'addressLocality' => 'Köln', 'postalCode' => '50667'],
];

$page = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'FAQ', 'post_name' => 'faq-jsonld', 'post_content' => 'Questions and answers.']);
$other = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Other', 'post_name' => 'other-jsonld', 'post_content' => 'Nothing here.']);
$draft = wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Draft', 'post_name' => 'draft-jsonld', 'post_content' => 'Not public.']);
$locked = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Locked', 'post_name' => 'locked-jsonld', 'post_password' => 'secret', 'post_content' => 'Private.']);

check(blocks_in(head_for($page)) === [], 'nothing printed before the fix');

// --- FAQ ---
$r = run_action(['path' => '/faq-jsonld/', 'key' => 'FAQPage', 'jsonld' => $faq]);
check($r['status'] === 'applied', 'the FAQ block is stored: ' . $r['message']);
check($r['rollback']['payload']['jsonld'] === null && $r['rollback']['payload']['key'] === 'FAQPage' && $r['rollback']['payload']['postId'] === $page, 'the inverse removes it from that page');
$head = head_for($page);
$blocks = blocks_in($head);
check(count($blocks) === 1 && $blocks[0]['@type'] === 'FAQPage' && count($blocks[0]['mainEntity']) === 2, 'the page prints its FAQ block');
check(strpos($head, '<script>alert(1)</script>') === false && strpos($blocks[0]['mainEntity'][0]['acceptedAnswer']['text'], '<') === false, 'tags in the text are stripped, nothing can close the script');
check(blocks_in(head_for($other)) === [], 'other pages are untouched');

// --- A business block next to the FAQ ---
$b = run_action(['postId' => $page, 'key' => 'LocalBusiness', 'jsonld' => $business]);
check($b['status'] === 'applied', 'the business block is stored: ' . $b['message']);
$types = array_map(function ($x) { return $x['@type']; }, blocks_in(head_for($page)));
check($types === ['FAQPage', 'Bakery'], 'both blocks are printed, FAQ first');

// --- What the connector refuses ---
check(run_action(['postId' => $page, 'key' => 'Product', 'jsonld' => $faq])['status'] === 'failed', 'an unknown block kind is refused');
check(run_action(['postId' => $page, 'key' => 'FAQPage', 'jsonld' => ['@type' => 'FAQPage', 'mainEntity' => []]])['status'] === 'failed', 'a FAQ without questions is refused');
$noanswer = $faq; unset($noanswer['mainEntity'][0]['acceptedAnswer']);
check(run_action(['postId' => $page, 'key' => 'FAQPage', 'jsonld' => $noanswer])['status'] === 'failed', 'a question without an answer is refused');
check(run_action(['postId' => $page, 'key' => 'LocalBusiness', 'jsonld' => array_merge($business, ['@type' => 'Casino'])])['status'] === 'failed', 'a type outside the business list is refused');
$noaddress = $business; unset($noaddress['address']);
check(run_action(['postId' => $page, 'key' => 'LocalBusiness', 'jsonld' => $noaddress])['status'] === 'failed', 'a business without an address is refused');
$badkey = $faq; $badkey['bad key!'] = 'x';
check(run_action(['postId' => $page, 'key' => 'FAQPage', 'jsonld' => $badkey])['status'] === 'failed', 'a property name that is not plain is refused');
check(run_action(['postId' => $draft, 'key' => 'FAQPage', 'jsonld' => $faq])['status'] === 'failed', 'an unpublished page is refused');
check(run_action(['path' => '/no-such-page/', 'key' => 'FAQPage', 'jsonld' => $faq])['status'] === 'failed', 'an unknown address is refused');
check(run_action(['postId' => $page, 'key' => 'FAQPage'])['status'] === 'failed', 'a request without data is refused');
check(count(blocks_in(head_for($page))) === 2, 'refused requests changed nothing');

// --- A password-protected page prints nothing ---
check(run_action(['postId' => $locked, 'key' => 'FAQPage', 'jsonld' => $faq])['status'] === 'applied', 'a block can be stored for a protected page');
check(blocks_in(head_for($locked)) === [], 'but a protected page does not print it');

// --- Undo ---
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied', 'undo of the FAQ block applies');
$types = array_map(function ($x) { return $x['@type']; }, blocks_in(head_for($page)));
check($types === ['Bakery'], 'only the business block remains after undoing the FAQ');

// Replacing a block, then undoing the replacement, puts the previous one back.
$faq2 = $faq; $faq2['mainEntity'][0]['name'] = 'Changed question here?';
run_action(['postId' => $page, 'key' => 'FAQPage', 'jsonld' => $faq]);
$replace = run_action(['postId' => $page, 'key' => 'FAQPage', 'jsonld' => $faq2]);
check($replace['rollback']['payload']['jsonld']['mainEntity'][0]['name'] === 'Do you bake gluten free bread?', 'the inverse of a replacement carries the previous block');
run_action($replace['rollback']['payload']);
$back = blocks_in(head_for($page));
check($back[0]['mainEntity'][0]['name'] === 'Do you bake gluten free bread?', 'undoing a replacement restores the previous block');

// --- Removing ---
check(run_action(['postId' => $page, 'key' => 'FAQPage', 'jsonld' => null])['status'] === 'applied', 'a block can be removed');
check(run_action(['postId' => $page, 'key' => 'LocalBusiness', 'jsonld' => null])['status'] === 'applied' && get_post_meta($page, '_getsafe360_page_jsonld', true) === '', 'removing the last block deletes the stored value');

// --- Capability ---
$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['pageJsonld'] === true, 'the capability is reported');

// Leave one block stored: the uninstall test checks it is removed with the plugin.
run_action(['postId' => $other, 'key' => 'FAQPage', 'jsonld' => $faq]);

exit($GLOBALS['fails'] ? 1 : 0);
