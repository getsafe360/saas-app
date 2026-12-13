<?php
// Runs inside WordPress via `wp eval-file`. Exits non-zero if any check fails.
// 1.25: JSON-LD with common mistakes is repaired as the page is sent; valid and unrepairable blocks are left alone.

$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
delete_option('getsafe360_schema_repair');
$GLOBALS['key'] = hash('sha256', 'integration-token');

function run_action($payload) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  $req->set_header('X-API-Key', $GLOBALS['key']);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => 'a-repair', 'type' => 'set_schema_repair', 'payload' => $payload]]]));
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
$c = connector();
$whole = PHP_OUTPUT_HANDLER_START | PHP_OUTPUT_HANDLER_FINAL;
function page($json) { return '<html><head><script type="application/ld+json">' . $json . '</script></head><body><p>x</p></body></html>'; }
function block($html) {
  preg_match('/<script type="application\/ld\+json">(.*?)<\/script>/s', $html, $m);
  return $m[1];
}
function repaired($c, $json, $whole) { return json_decode(block($c->repair_schema_blocks(page($json), $whole)), true); }

$good = '{"@context":"https://schema.org","@type":"Organization","name":"Acme"}';
check($c->repair_schema_blocks(page($good), $whole) === page($good), 'a valid block is not touched, byte for byte');

$r = repaired($c, '{"@type":"Organization","name":"Acme",}', $whole);
check(is_array($r) && $r['name'] === 'Acme', 'a trailing comma is repaired');
$r = repaired($c, '{"@type":"Article","headline":"Two' . "\n" . 'lines"}', $whole);
check(is_array($r) && $r['headline'] === "Two\nlines", 'a raw line break inside a string is repaired and kept');
$r = repaired($c, "{\n// the brand\n\"@type\":\"Organization\", /* x */ \"name\":\"Acme\"\n}", $whole);
check(is_array($r) && $r['name'] === 'Acme', 'comments are removed');
$r = repaired($c, "\xEF\xBB\xBF{\"@type\":\"Organization\"}", $whole);
check(is_array($r) && $r['@type'] === 'Organization', 'a byte order mark is removed');
$r = repaired($c, '<!-- {"@type":"Organization","name":"Wrapped"} -->', $whole);
check(is_array($r) && $r['name'] === 'Wrapped', 'a comment wrapper is removed');
$r = repaired($c, '{"@type":"Organization","url":"https://a.de/x,}","name":"a, ]b",}', $whole);
check(is_array($r) && $r['url'] === 'https://a.de/x,}' && $r['name'] === 'a, ]b', 'commas and brackets inside strings are kept');
$fixed = block($c->repair_schema_blocks(page('{"@type":"Product","name":"a<b>c & d",}'), $whole));
check(strpos($fixed, '<') === false && strpos($fixed, '\u003C') !== false && json_decode($fixed, true)['name'] === 'a<b>c & d', 'markup in a repaired value is escaped so it cannot end the script');

$broken = '{"@type":"Organization","name":';
check($c->repair_schema_blocks(page($broken), $whole) === page($broken), 'a block that cannot be repaired stays exactly as it was');
check($c->repair_schema_blocks(page('not json at all'), $whole) === page('not json at all'), 'text that is not JSON stays as it was');
check($c->repair_schema_blocks(page('{"a":1,}'), PHP_OUTPUT_HANDLER_START) === page('{"a":1,}'), 'a response sent in parts is left alone');
check($c->repair_schema_blocks('<div>no data</div>', $whole) === '<div>no data</div>', 'a page without structured data is left alone');

$two = '<script type="application/ld+json">{"a":1,}</script><p>mid</p><script type="application/ld+json">{"b":2}</script>';
$out = $c->repair_schema_blocks($two, $whole);
check(substr_count($out, 'application/ld+json') === 2 && strpos($out, '<p>mid</p>') !== false && strpos($out, '{"b":2}') !== false && strpos($out, '{"a":1}') !== false, 'every block on the page is handled on its own');

// Gating and undo.
$level = ob_get_level();
$c->start_schema_repair_buffer();
check(ob_get_level() === $level, 'nothing is buffered while the setting is off');
$on = run_action(['enabled' => true]);
check($on['status'] === 'applied' && (bool) get_option('getsafe360_schema_repair'), 'repair switched on');
check($on['rollback']['payload'] === ['enabled' => false], 'the undo switches it off');
$undo = run_action($on['rollback']['payload']);
check($undo['status'] === 'applied' && !get_option('getsafe360_schema_repair'), 'undo switches it off');
check(run_action([])['status'] === 'failed', 'a request without a setting is refused');
check(run_action(['enabled' => 'yes'])['status'] === 'failed', 'a setting that is not true or false is refused');

$req = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$req->set_header('X-API-Key', $GLOBALS['key']);
check(rest_do_request($req)->get_data()['capabilities']['schemaRepair'] === true, 'the capability is reported');

exit($GLOBALS['fails'] ? 1 : 0);
