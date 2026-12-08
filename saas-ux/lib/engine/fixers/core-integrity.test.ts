import assert from 'node:assert/strict';
import test from 'node:test';

import audit17 from '../wordpress/__fixtures__/audit-wp-7.1.4-plugin-1.7.json';
import { evaluateWordPressHealthFromApiData } from '../wordpress/view';
import { fixModeFor } from './catalog';
import { getFixer } from './registry';
import { isCorePath, parseCoreFiles } from '@/lib/wordpress/core-files';
import { parseRollbackRequest } from '@/lib/wordpress/rollback';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const findings = (audit: unknown) =>
  new Map(
    evaluateWordPressHealthFromApiData({
      connectionStatus: { isConnected: true },
      cms: { type: 'wordpress' },
      wordpressTelemetry: { snapshot: { inspectedAt: '2026-11-09T00:00:00Z', audit } },
    }).findings.map((finding) => [finding.id, finding]),
  );

test('core integrity findings: guided since plugin 1.14, no automatic fixer', () => {
  const audit: any = clone(audit17);
  audit.redFlags = { ...audit.redFlags, coreModifiedFiles: 2, unexpectedCoreFiles: 1 };
  const byId = findings(audit);

  const modified = byId.get('red-flag-core-modifications');
  assert.equal(modified?.status, 'fail');
  assert.equal(fixModeFor(modified?.fix?.fixerId, modified?.fix?.automation), 'guided');
  assert.equal(getFixer(modified?.fix?.fixerId), undefined, 'the plugin no longer restores core files');

  const unexpected = byId.get('red-flag-unexpected-core-files');
  assert.equal(unexpected?.status, 'fail');
  assert.equal(unexpected?.severity, 'critical');
  assert.equal(unexpected?.summary, '1 PHP file in wp-admin or wp-includes is not part of WordPress.');
  assert.equal(fixModeFor(unexpected?.fix?.fixerId, unexpected?.fix?.automation), 'guided');
  assert.equal(getFixer(unexpected?.fix?.fixerId), undefined, 'the plugin no longer quarantines core files');
});

test('connectors before 1.9 leave the unexpected-files check unknown', () => {
  const finding = findings(audit17).get('red-flag-unexpected-core-files');
  assert.equal(finding?.status, 'unknown');
  assert.equal(finding?.summary, 'Needs the GetSafe 360 plugin 1.9 or newer.');
});

test('core paths: never wp-config.php, wp-content or traversal', () => {
  assert.ok(isCorePath('wp-includes/version.php'));
  assert.ok(isCorePath('wp-login.php'));
  for (const bad of [
    'wp-config.php',
    'wp-content/plugins/x.php',
    '../etc/passwd',
    'wp-includes/../wp-config.php',
    'wp-includes/./functions.php',
    'wp-includes//functions.php',
    './wp-login.php',
    '/wp-login.php',
    'wp-includes/',
    'a b.php',
    42,
  ]) {
    assert.equal(isCorePath(bad), false, String(bad));
  }
  const parsed = parseCoreFiles({
    success: true,
    version: '7.1.4',
    modified: ['wp-includes/version.php', 'wp-config.php'],
    unexpected: ['wp-includes/x.php', '../evil.php'],
    complete: true,
  });
  assert.deepEqual(parsed?.modified, ['wp-includes/version.php']);
  assert.deepEqual(parsed?.unexpected, ['wp-includes/x.php']);
  assert.equal(parseCoreFiles({ modified: 'x' }), null);
});

test('core file actions are gone from the connector contract', () => {
  const id = 'c'.repeat(32);
  for (const type of ['restore_core_backup', 'restore_core_files', 'quarantine_core_files']) {
    assert.equal(
      parseRollbackRequest({ id: 'r', type, payload: { restorePoint: id, paths: 'modified' } }),
      null,
      type,
    );
  }
});
