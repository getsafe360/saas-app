<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.27: a page whose <html> tag names no language gets the site language.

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
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-lang', 'type' => 'set_page_language', 'payload' => $payload]]]));
  return rest_do_request($req)->get_data()['results'][0];
}

function connector() {
  foreach ($GLOBALS['wp_filter']['template_redirect']->callbacks as $callbacks) {
    foreach ($callbacks as $cb) {
      if (is_array($cb['function']) && $cb['function'][0] instanceof GetSafe360_AI) return $cb['function'][0];
    }
  }
  return null;
}
$plugin = connector();
$whole = PHP_OUTPUT_HANDLER_START | PHP_OUTPUT_HANDLER_FINAL;
$page = function ($tag) { return "<!doctype html>$tag<head><title>x</title></head><body><p>Hi</p></body></html>"; };

// --- Switch on ---
delete_option('getsafe360_page_language');
$r = run_action(['enabled' => true]);
check($r['status'] === 'applied' && get_option('getsafe360_page_language'), 'the setting is switched on');
check($r['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');

// --- Output handler ---
$de = function () { return 'de_DE'; };
add_filter('locale', $de, 99);
$out = $plugin->add_page_language($page('<html>'), $whole);
check(strpos($out, '<html lang="de-DE">') !== false, 'a bare <html> tag gets the site language');
$out = $plugin->add_page_language($page('<html class="no-js" data-x="1">'), $whole);
check(strpos($out, '<html lang="de-DE" class="no-js" data-x="1">') !== false, 'other attributes are kept');
$already = $page('<html lang="fr-FR">');
check($plugin->add_page_language($already, $whole) === $already, 'a page that names a language is left alone');
$xml = $page('<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">');
check($plugin->add_page_language($xml, $whole) === $xml, 'xml:lang counts as naming a language');
$data = $page('<html data-lang="x">');
check(strpos($plugin->add_page_language($data, $whole), '<html lang="de-DE" data-lang="x">') !== false, 'data-lang does not count');
$fragment = '<div>no document</div>';
check($plugin->add_page_language($fragment, $whole) === $fragment, 'a fragment without <html> is left alone');
$chunk = $page('<html>');
check($plugin->add_page_language($chunk, PHP_OUTPUT_HANDLER_START) === $chunk, 'a response sent in parts is left alone');
remove_filter('locale', $de, 99);

// --- Undo and refusals ---
$undo = run_action($r['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_page_language'), 'undo switches it off');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['pageLanguage'] === true, 'the capability is reported');

delete_option('getsafe360_page_language');
exit($GLOBALS['fails'] ? 1 : 0);
