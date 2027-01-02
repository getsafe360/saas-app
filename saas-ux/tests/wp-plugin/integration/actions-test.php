<?php
// Runs inside WordPress via `wp eval-file`. Exercises the connector actions
// against a real WordPress install: security settings wait for the
// administrator's approval, content actions apply at once, and every change
// can be undone.

// eval-file runs this file inside a function, so the counter must live in $GLOBALS.
$GLOBALS['fails'] = 0;
function check($ok, $label) {
  echo ($ok ? 'ok: ' : 'FAIL: '), $label, "\n";
  if (!$ok) $GLOBALS['fails']++;
}

update_option('getsafe360_connector', ['site_token' => 'integration-token']);
$key = hash('sha256', 'integration-token');

function run_action($key, $type, $payload, $id = 'test-action', $run_id = null) {
  $req = new WP_REST_Request('POST', '/getsafe360/v1/actions');
  if ($key) $req->set_header('X-API-Key', $key);
  $req->set_header('Content-Type', 'application/json');
  $req->set_body(wp_json_encode(['actions' => [['id' => $id, 'type' => $type, 'payload' => $payload, 'runId' => $run_id]]]));
  $res = rest_do_request($req);
  $data = $res->get_data();
  return $res->get_status() === 200 ? $data['results'][0] : ['status' => 'http-' . $res->get_status()];
}

function replay_rollback($key, $result) {
  $rb = $result['rollback'];
  // Round-trip through JSON exactly like the SaaS stores and replays it.
  $rb = json_decode(wp_json_encode($rb), true);
  return run_action($key, $rb['type'], $rb['payload'], $rb['id']);
}

function audit($key) {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/audit');
  $req->set_header('X-API-Key', $key);
  return rest_do_request($req)->get_data();
}

// The connector instance WordPress loaded keeps a per-request state cache; each
// REST call below goes through that same instance, as in production.
wp_set_current_user(get_user_by('login', 'admin')->ID);

$denied = run_action(null, 'cleanup_database', ['task' => 'expired_transients'])['status'];
check(in_array($denied, ['http-401', 'http-403'], true), 'actions refuse requests without the key');

// ---------- security settings wait for the administrator's approval (1.14) ----------
// The REST route only proposes them. They are applied when an administrator
// approves them in wp-admin, which runs handle_owner_decision() after its nonce
// and capability checks; the test calls it directly, on the instance that
// serves REST so the state cache is shared.
function connector() {
  foreach ($GLOBALS['wp_filter']['rest_api_init']->callbacks as $callbacks) {
    foreach ($callbacks as $callback) {
      if (is_array($callback['function']) && $callback['function'][0] instanceof GetSafe360_AI) {
        return $callback['function'][0];
      }
    }
  }
  throw new RuntimeException('connector instance not found');
}

function decide($decision, $id) {
  $m = new ReflectionMethod(connector(), 'handle_owner_decision');
  $m->setAccessible(true);
  return $m->invoke(connector(), $decision, $id);
}

function pull_connector($key) {
  $req = new WP_REST_Request('GET', '/getsafe360/v1/pull');
  $req->set_header('X-API-Key', $key);
  return rest_do_request($req)->get_data();
}

function pending_ids($key) {
  return array_column(pull_connector($key)['pendingApproval'], 'id');
}

function proposed($res) {
  return $res['status'] === 'skipped' && ($res['pendingApproval'] ?? false) === true;
}

// ---------- file editor lock ----------
check(current_user_can('edit_plugins'), 'admin can edit plugin files before the lock');
$file_editor_run = wp_generate_uuid4();
delete_option('getsafe360_undone_changes');
$res = run_action($key, 'update_connector_setting', ['key' => 'disableFileEditor', 'enabled' => true], 'file-editor', $file_editor_run);
check(proposed($res), 'file editor lock is proposed, not applied');
check(current_user_can('edit_plugins'), 'nothing changes before approval');
check(in_array('file-editor', pending_ids($key), true), 'the proposal is listed as pending in /pull');
check(in_array($file_editor_run, array_column(pull_connector($key)['pendingApproval'], 'runId'), true), 'the pending proposal identifies its dashboard run');
check(audit($key)['security']['fileEditDisabled'] === false, 'audit still reports the file editor as enabled');
list($type) = decide('approve', 'file-editor');
check($type === 'success', 'the administrator approves the file editor lock');
check(!current_user_can('edit_plugins') && !current_user_can('edit_themes'), 'admin can no longer edit plugin or theme files');
check(audit($key)['security']['fileEditDisabled'] === true, 'audit reports the file editor as disabled');
check(!in_array('file-editor', pending_ids($key), true), 'an approved proposal is no longer pending');
check(isset(get_option('getsafe360_local_changes', [])['file-editor']), 'the applied change is listed in the plugin page with its undo');
list($type) = decide('undo', 'file-editor');
check($type === 'success' && current_user_can('edit_plugins'), 'undo in WordPress unlocks the file editor');
$undo_receipts = pull_connector($key)['undoneChanges'];
check(count($undo_receipts) === 1 && $undo_receipts[0]['runId'] === $file_editor_run && strtotime($undo_receipts[0]['undoneAt']) !== false, 'the connector reports a timestamped undo for the original dashboard run');
$next_file_editor_run = wp_generate_uuid4();
run_action($key, 'update_connector_setting', ['key' => 'disableFileEditor', 'enabled' => true], 'file-editor', $next_file_editor_run);
decide('dismiss', 'file-editor');
check(pull_connector($key)['undoneChanges'] === $undo_receipts, 'dismissing a later run of the same fixer preserves only the original undo receipt');

// A dismissed proposal changes nothing.
run_action($key, 'update_connector_setting', ['key' => 'disableXmlRpc', 'enabled' => true], 'xmlrpc');
list($type) = decide('dismiss', 'xmlrpc');
check($type === 'info' && !in_array('xmlrpc', pending_ids($key), true), 'a dismissed proposal leaves the queue');
check(empty(get_option('getsafe360_action_state', [])['disableXmlRpc']), 'a dismissed proposal changes nothing');
list($type) = decide('approve', 'xmlrpc');
check($type === 'error', 'a dismissed proposal cannot be approved afterwards');

// Unsupported settings are refused up front, never queued.
$res = run_action($key, 'update_connector_setting', ['key' => 'enableCoreSecurityUpdates', 'enabled' => true], 'removed-setting');
check($res['status'] === 'failed' && !in_array('removed-setting', pending_ids($key), true), 'removed settings are refused and not queued');

// ---------- default role ----------
update_option('users_can_register', 1);
update_option('default_role', 'administrator');
check(audit($key)['security']['defaultRoleIsAdmin'] === true, 'audit flags administrator as default role');
$res = run_action($key, 'set_default_role', ['role' => 'subscriber'], 'role-1');
check(proposed($res) && get_option('default_role') === 'administrator', 'the new default role is proposed, not applied');
list($type) = decide('approve', 'role-1');
check($type === 'success' && get_option('default_role') === 'subscriber', 'default role becomes subscriber once approved');
check(empty(get_option('getsafe360_local_changes', [])['role-1']['rollback']), 'replacing an administrator default role cannot be undone');
check(run_action($key, 'set_default_role', ['role' => 'administrator'], 'role-2')['status'] === 'failed', 'refuses to make administrator the default role');
check(run_action($key, 'set_default_role', ['role' => 'editor'], 'role-3')['status'] === 'failed', 'refuses editor-level roles too');
check(array_intersect(['role-2', 'role-3'], pending_ids($key)) === [], 'refused proposals are not queued');
check(get_option('default_role') === 'subscriber', 'refused requests change nothing');
update_option('default_role', 'author');
run_action($key, 'set_default_role', ['role' => 'subscriber'], 'role-4');
decide('approve', 'role-4');
list($type) = decide('undo', 'role-4');
check($type === 'success' && get_option('default_role') === 'author', 'undo restores an unprivileged previous role');
update_option('users_can_register', 0);
update_option('default_role', 'subscriber');

// ---------- wp-config.php permissions ----------
$config = file_exists(ABSPATH . 'wp-config.php') ? ABSPATH . 'wp-config.php' : dirname(ABSPATH) . '/wp-config.php';
$original_mode = fileperms($config) & 0777;
chmod($config, 0644);
clearstatcache();
check(audit($key)['security']['wpConfigWorldReadable'] === true, 'audit flags a world-readable wp-config.php');
$res = run_action($key, 'set_config_permissions', ['mode' => 'tighten'], 'perm-1');
clearstatcache();
check(proposed($res) && (fileperms($config) & 0777) === 0644, 'tightening wp-config.php is proposed, not applied');
decide('approve', 'perm-1');
clearstatcache();
check((fileperms($config) & 0777) === 0640, 'tightens wp-config.php to 640 once approved');
check(audit($key)['security']['wpConfigWorldReadable'] === false, 'audit reports wp-config.php as private');
// A world-writable mode may be proposed, but approving it is refused and changes nothing.
run_action($key, 'set_config_permissions', ['mode' => '0666'], 'perm-2');
list($type) = decide('approve', 'perm-2');
clearstatcache();
check($type === 'error' && (fileperms($config) & 0777) === 0640, 'refuses a world-writable mode when approved');
decide('undo', 'perm-1');
clearstatcache();
check((fileperms($config) & 0777) === 0644, 'undo restores 644');
chmod($config, $original_mode);

// ---------- security headers ----------
$res = run_action($key, 'set_security_headers', ['headers' => ['X-Content-Type-Options' => 'nosniff']], 'headers-1');
check(proposed($res) && empty(get_option('getsafe360_security_headers', [])), 'security headers are proposed, not applied');
check(run_action($key, 'set_security_headers', ['headers' => ['Set-Cookie' => 'a=b']], 'headers-2')['status'] === 'failed', 'a header outside the allowlist is refused');
decide('approve', 'headers-1');
check((get_option('getsafe360_security_headers', [])['X-Content-Type-Options'] ?? '') === 'nosniff', 'the approved security header is stored');
decide('undo', 'headers-1');
check(empty(get_option('getsafe360_security_headers', [])['X-Content-Type-Options'] ?? ''), 'undo removes the header again');

// ---------- features removed in 1.14 are not offered ----------
foreach (['update_plugins', 'restore_plugins', 'restore_core_files', 'quarantine_core_files', 'restore_core_backup'] as $removed) {
  $res = run_action($key, $removed, ['plugins' => 'outdated'], 'removed-' . $removed);
  check($res['status'] === 'skipped' && empty($res['pendingApproval']), "$removed is skipped, not queued or applied");
}

// ---------- plugin auto-updates (1.46) ----------
foreach (['wp-admin/includes/plugin.php', 'wp-admin/includes/class-wp-automatic-updater.php', 'wp-admin/includes/update.php'] as $file) {
  if (file_exists(ABSPATH . $file)) require_once ABSPATH . $file;
}
$updater_off = !class_exists('WP_Automatic_Updater') || (new WP_Automatic_Updater())->is_disabled()
  || !function_exists('wp_is_auto_update_enabled_for_type') || !wp_is_auto_update_enabled_for_type('plugin');
$before = get_site_option('auto_update_plugins', []);
$res = run_action($key, 'set_plugin_auto_updates', ['enabled' => true], 'auto-upd-1');
check(proposed($res) && get_site_option('auto_update_plugins', []) === $before, 'plugin auto-updates are proposed, not applied, until approved');
check(run_action($key, 'set_plugin_auto_updates', ['nonsense' => 1], 'auto-upd-bad')['status'] === 'failed', 'a request without a setting is refused');
if ($updater_off) {
  list($type) = decide('approve', 'auto-upd-1');
  check($type === 'error' && get_site_option('auto_update_plugins', []) === $before, 'approving changes nothing while the site switches updates off');
} else {
  list($type) = decide('approve', 'auto-upd-1');
  $installed = array_keys(get_plugins());
  check($type === 'success' && array_diff($installed, (array) get_site_option('auto_update_plugins', [])) === [], 'approving turns on auto-updates for every installed plugin');
  check(audit($key)['autoUpdates']['pluginsEnabled'] === count($installed), 'audit reports every plugin updating automatically');
  list($type) = decide('undo', 'auto-upd-1');
  check($type === 'success' && array_values((array) get_site_option('auto_update_plugins', [])) === array_values($before), 'undo restores the previous plugin list');
}

// ---------- automatic security fixes, once the administrator allows them (1.46) ----------
check(get_option('getsafe360_auto_apply', false) === false, 'automatic fixes are off by default');
update_option('getsafe360_auto_apply', 1);
update_option('default_role', 'author');
$res = run_action($key, 'set_default_role', ['role' => 'subscriber'], 'auto-role-1');
check($res['status'] === 'applied' && get_option('default_role') === 'subscriber', 'with automatic fixes on, a security change applies at once');
check(!in_array('auto-role-1', pending_ids($key), true), 'an automatically applied change is not left waiting');
check(isset(get_option('getsafe360_local_changes', [])['auto-role-1']), 'an automatically applied change is logged for undo in wp-admin');
check(run_action($key, 'set_default_role', ['role' => 'administrator'], 'auto-role-2')['status'] === 'failed' && get_option('default_role') === 'subscriber', 'automatic mode still refuses an administrator default role');
update_option('getsafe360_auto_apply', 0);
update_option('default_role', 'subscriber');
$res = run_action($key, 'set_default_role', ['role' => 'subscriber'], 'auto-role-3');
check(proposed($res), 'with automatic fixes off again, changes wait for approval');
decide('dismiss', 'auto-role-3');

// ---------- unused plugins and themes (1.47) ----------
$plugin_dir = WP_PLUGIN_DIR . '/gs-unused-test';
wp_mkdir_p($plugin_dir);
file_put_contents($plugin_dir . '/gs-unused-test.php', "<?php\n/*\nPlugin Name: GS Unused Test\nVersion: 1.0\n*/\n");
wp_cache_delete('plugins', 'plugins');
$audit = audit($key);
$names = array_column($audit['plugins']['items'], 'file');
check(in_array('gs-unused-test/gs-unused-test.php', $names, true), 'audit lists the plugin file name');
check(isset($audit['themes']['items']) && count($audit['themes']['items']) > 0, 'audit lists the installed themes');

$res = run_action($key, 'delete_plugins', ['plugins' => ['gs-unused-test/gs-unused-test.php']], 'del-plug-1');
check(proposed($res) && file_exists($plugin_dir . '/gs-unused-test.php'), 'deleting a plugin is proposed, not done, until approved');
check(run_action($key, 'delete_plugins', ['plugins' => ['../wp-config.php']], 'del-plug-bad')['status'] === 'failed', 'a path outside the plugins folder is refused');
check(run_action($key, 'delete_plugins', ['plugins' => []], 'del-plug-empty')['status'] === 'failed', 'an empty list is refused');
list($type) = decide('approve', 'del-plug-1');
if (get_filesystem_method() === 'direct') {
  check($type === 'success' && !file_exists($plugin_dir . '/gs-unused-test.php'), 'approving deletes the unused plugin');
} else {
  check($type === 'error' && file_exists($plugin_dir . '/gs-unused-test.php'), 'without direct file access nothing is deleted');
}

// An active plugin and the connector itself are never deleted, even when named.
$self = plugin_basename(GETSAFE360_PLUGIN_FILE);
update_option('getsafe360_auto_apply', 1);
$res = run_action($key, 'delete_plugins', ['plugins' => [$self]], 'del-self');
check($res['status'] === 'skipped' && file_exists(GETSAFE360_PLUGIN_FILE), 'the connector never deletes itself');
$active_theme = wp_get_theme()->get_stylesheet();
$res = run_action($key, 'delete_themes', ['themes' => [$active_theme]], 'del-active-theme');
check($res['status'] === 'skipped' && wp_get_theme($active_theme)->exists(), 'the active theme is never deleted');
update_option('getsafe360_auto_apply', 0);
@unlink($plugin_dir . '/gs-unused-test.php');
@rmdir($plugin_dir);

// ---------- database cleanup ----------
$post_id = wp_insert_post(['post_title' => 'Revision test', 'post_content' => 'v0', 'post_status' => 'publish']);
for ($i = 1; $i <= 8; $i++) {
  wp_update_post(['ID' => $post_id, 'post_content' => "v$i"]);
}
$audit = audit($key);
check($audit['database']['revisionsRemovable'] >= 3, 'audit counts revisions beyond the newest 5 per post');
$res = run_action($key, 'cleanup_database', ['task' => 'revisions']);
check($res['status'] === 'applied' && $res['rollback'] === null, 'revision cleanup applies and is final');
check(count(wp_get_post_revisions($post_id)) === 5, 'keeps the newest 5 revisions of the post');
check(audit($key)['database']['revisionsRemovable'] === 0, 'nothing left to remove');
$newest = array_values(wp_get_post_revisions($post_id))[0];
check($newest->post_content === 'v8', 'the newest revision survives');
wp_delete_post($post_id, true);

// Many revisions: more than one 500-row step, and a spent budget deletes nothing.
$big = wp_insert_post(['post_title' => 'Busy page', 'post_content' => 'v0', 'post_status' => 'publish', 'post_type' => 'page']);
for ($i = 1; $i <= 620; $i++) {
  $GLOBALS['wpdb']->update($GLOBALS['wpdb']->posts, ['post_content' => "v$i"], ['ID' => $big]);
  clean_post_cache($big);
  _wp_put_post_revision(get_post($big));
}
$connector = $GLOBALS['getsafe360_connector_instance'] ?? new GetSafe360_AI();
$trim = new ReflectionMethod($connector, 'trim_revisions');
$trim->setAccessible(true);
$spent = $trim->invoke($connector, 5, microtime(true) - 1);
check($spent['deleted'] === 0 && $spent['remaining'] >= 615, 'a spent budget deletes nothing and reports what remains');
$res = run_action($key, 'cleanup_database', ['task' => 'revisions']);
check($res['status'] === 'applied' && count(wp_get_post_revisions($big)) === 5, 'clears hundreds of revisions in bounded steps, keeping 5');
check(strpos($res['message'], 'more remain') === false, 'reports nothing left over');
wp_delete_post($big, true);

for ($i = 0; $i < 3; $i++) {
  update_option("_transient_timeout_gs360_test_$i", time() - 3600, false);
  update_option("_transient_gs360_test_$i", 'stale', false);
}
check(audit($key)['database']['expiredTransients'] >= 3, 'audit counts expired transients');
$res = run_action($key, 'cleanup_database', ['task' => 'expired_transients']);
check($res['status'] === 'applied' && audit($key)['database']['expiredTransients'] === 0, 'removes expired transients');
check($GLOBALS['wpdb']->get_var("SELECT COUNT(*) FROM {$GLOBALS['wpdb']->options} WHERE option_name LIKE '\\_transient\\_gs360\\_test%'") === '0', 'the transient values are gone too');

check(run_action($key, 'cleanup_database', ['task' => 'everything'])['status'] === 'failed', 'rejects unknown cleanup tasks');
check(run_action($key, 'drop_tables', [])['status'] === 'skipped', 'skips unknown action types');

$cap = new WP_REST_Request('GET', '/getsafe360/v1/capabilities');
$cap->set_header('X-API-Key', $key);
$caps = rest_do_request($cap)->get_data()['capabilities'];
foreach (['securityDisableFileEditor', 'securityDefaultRole', 'securityConfigPermissions', 'databaseCleanup', 'ownerApproval'] as $name) {
  check(!empty($caps[$name]), "advertises $name");
}
check(!empty($caps['autoUpdatesPlugins']), 'advertises autoUpdatesPlugins');
check(array_key_exists('autoApply', $caps) && $caps['autoApply'] === false, 'reports automatic fixes as off by default');
check(array_key_exists('deleteUnused', $caps), 'reports whether unused plugins and themes can be deleted');
foreach (['autoUpdatesCore', 'pluginUpdates', 'coreIntegrity'] as $name) {
  check(empty($caps[$name]), "no longer advertises $name");
}
check(array_diff(['set_security_headers', 'set_config_permissions', 'set_default_role', 'update_connector_setting', 'set_plugin_auto_updates', 'delete_plugins', 'delete_themes'], $caps['ownerApprovalTypes']) === [], 'advertises the types that wait for approval');

exit($GLOBALS['fails'] ? 1 : 0);
