<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.36: robots.txt keeps crawlers out of internal search results and comment-reply links.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-trap', 'type' => 'set_crawl_traps', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}
function robots($start = "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n") {
  return apply_filters('robots_txt', $start, (bool) get_option('blog_public'));
}

// robots.txt rules need a root install; this test site may live in a subfolder.
$GLOBALS['urls'] = [get_option('home'), get_option('siteurl')];
update_option('home', 'https://example.test');
update_option('siteurl', 'https://example.test');
update_option('blog_public', '1');
delete_option('getsafe360_crawl_traps');
@unlink(ABSPATH . 'robots.txt');

// --- Off: robots.txt is untouched ---
check(strpos(robots(), '/?s=') === false, 'nothing is added while the setting is off');

// --- On ---
$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_crawl_traps'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
$out = robots();
check(strpos($out, 'Disallow: /?s=') !== false && strpos($out, 'Disallow: /search/') !== false && strpos($out, 'Disallow: /*?replytocom=') !== false, 'the rules are added');
check(preg_match('/User-agent: \*\nDisallow: \/\?s=/', $out) === 1, 'they join the existing * group');
check(strpos($out, 'Disallow: /wp-admin/') !== false, 'the existing rules stay');
check(substr_count(robots($out), 'Disallow: /?s=') === 1, 'a rule already there is not added twice');
check(strpos(robots("Sitemap: https://x.example/s.xml\n"), "User-agent: *\nDisallow: /?s=") !== false, 'without a * group, one is added');
check(run_action(['enabled' => true])['status'] === 'skipped', 'switching on twice changes nothing');

// --- Undo ---
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_crawl_traps'), 'undo switches it off');
check(strpos(robots(), '/?s=') === false, 'and robots.txt is as before');

// --- Refusals ---
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');
update_option('blog_public', '0');
check(run_action(['enabled' => true])['status'] === 'failed' && !get_option('getsafe360_crawl_traps'), 'refused while the site is hidden from search engines');
check(strpos(robots("User-agent: *\nDisallow: /\n"), '/?s=') === false, 'a hidden site keeps its robots.txt as WordPress wrote it');
update_option('blog_public', '1');
file_put_contents(ABSPATH . 'robots.txt', "User-agent: *\n");
check(run_action(['enabled' => true])['status'] === 'failed' && !get_option('getsafe360_crawl_traps'), 'refused when a robots.txt file exists on the server');
@unlink(ABSPATH . 'robots.txt');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(isset(rest_do_request($req)->get_data()['capabilities']['crawlTraps']), 'the capability is reported');

delete_option('getsafe360_crawl_traps');
update_option('home', $GLOBALS['urls'][0]);
update_option('siteurl', $GLOBALS['urls'][1]);
exit($GLOBALS['fails'] ? 1 : 0);
