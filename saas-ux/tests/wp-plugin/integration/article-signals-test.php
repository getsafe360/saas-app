<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.23: author and date tags on posts and pages that lack them; login names never published; undo.

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
delete_option('getsafe360_article_signals');
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-signals', 'type' => 'set_article_signals', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function head_for($id) {
  $GLOBALS['wp_query'] = new WP_Query();
  $GLOBALS['wp_query']->query(['p' => $id, 'post_type' => get_post_type($id)]);
  $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
  ob_start();
  do_action('wp_head');
  return ob_get_clean();
}

$named = wp_insert_user(['user_login' => 'anaruiz', 'user_pass' => wp_generate_password(), 'display_name' => 'Ana Ruiz', 'role' => 'author']);
$bare = wp_insert_user(['user_login' => 'editor1', 'user_pass' => wp_generate_password(), 'display_name' => 'editor1', 'role' => 'author']);
$mail = wp_insert_user(['user_login' => 'maria', 'user_pass' => wp_generate_password(), 'display_name' => 'maria@example.com', 'role' => 'author']);
$post = wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Recipe', 'post_content' => 'Mix.', 'post_author' => $named]);
$post_bare = wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Login author', 'post_content' => 'x', 'post_author' => $bare]);
$post_mail = wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Email author', 'post_content' => 'x', 'post_author' => $mail]);
$page = wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'About', 'post_content' => 'Us.', 'post_author' => $named]);
$draft = wp_insert_post(['post_type' => 'post', 'post_status' => 'draft', 'post_title' => 'Secret', 'post_content' => 'x', 'post_author' => $named]);

check(strpos(head_for($post), 'GetSafe 360 AI: author') === false, 'nothing is added before the fix');

$on = run_action(['enabled' => true]);
check($on['status'] === 'applied' && (bool) get_option('getsafe360_article_signals'), 'author and date tags switched on');
check($on['rollback']['payload'] === ['enabled' => false], 'the undo switches them off');

$head = head_for($post);
check(strpos($head, '<meta name="author" content="Ana Ruiz">') !== false, 'a post names its author');
check(strpos($head, '<meta property="article:published_time" content="' . esc_attr(get_the_date('c', $post)) . '">') !== false, 'a post states when it was published');
check(strpos($head, 'article:modified_time') !== false, 'and when it was last changed');

$head = head_for($page);
check(strpos($head, 'name="author"') === false && strpos($head, 'article:modified_time') !== false, 'a page gets dates but no author tag');

check(strpos(head_for($post_bare), 'name="author"') === false, 'a login name is never published as the author');
check(strpos(head_for($post_mail), 'name="author"') === false, 'an email address is never published as the author');
check(strpos(head_for($post_bare), 'article:modified_time') !== false, 'such a post still gets its dates');

// Tags another plugin printed win.
$other = function () { echo '<meta name="author" content="Someone Else">' . "\n" . '<meta property="article:modified_time" content="2020-01-01T00:00:00+00:00">' . "\n"; };
add_action('wp_head', $other, 5);
$head = head_for($post);
check(substr_count($head, 'name="author"') === 1 && strpos($head, 'Someone Else') !== false, 'an existing author tag is kept, not duplicated');
check(substr_count($head, 'article:modified_time') === 1, 'an existing modified time is kept');
check(strpos($head, 'article:published_time') !== false, 'the missing published time is still added');
remove_action('wp_head', $other, 5);

// Refusals and undo.
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');
$undo = run_action($on['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_article_signals'), 'undo switches them off');
check(strpos(head_for($post), 'GetSafe 360 AI: author') === false, 'and the tags are gone');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['articleSignals'] === true, 'the capability is reported');

exit($GLOBALS['fails'] ? 1 : 0);
