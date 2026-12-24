import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';
import { getFixer } from '@/lib/engine/fixers/registry';
import { AUTOMATIC_FIXER_IDS } from '@/lib/engine/fixers/catalog';

test('the inverse of turning plugin auto-updates on restores the previous list', () => {
  const inverse = parseRollbackRequest({
    id: 'r',
    type: 'set_plugin_auto_updates',
    payload: { restore: ['akismet/akismet.php', 'hello.php'] },
  });
  assert.deepEqual(inverse, {
    id: 'r',
    type: 'set_plugin_auto_updates',
    payload: { restore: ['akismet/akismet.php', 'hello.php'] },
  });
  assert.deepEqual(parseRollbackRequest({ id: 'r', type: 'set_plugin_auto_updates', payload: { restore: [] } })?.payload, { restore: [] });
});

test('an inverse with anything but plain plugin file names is refused', () => {
  const bad = (restore: unknown) => parseRollbackRequest({ id: 'r', type: 'set_plugin_auto_updates', payload: { restore } });
  assert.equal(bad('akismet/akismet.php'), null);
  assert.equal(bad(['../wp-config.php']), null);
  assert.equal(bad(['plugin/evil.txt']), null);
  assert.equal(bad([1]), null);
  assert.equal(bad(undefined), null);
});

test('the plugin auto-update fixer is registered, automatic and sends a fixed request', () => {
  const fixer = getFixer('wordpress-enable-plugin-auto-updates');
  assert.ok(fixer && AUTOMATIC_FIXER_IDS.has('wordpress-enable-plugin-auto-updates'));
  const action = { id: 'a1', payload: {} } as never;
  assert.deepEqual((fixer as { toConnectorRequest(a: unknown): unknown }).toConnectorRequest(action), {
    id: 'a1',
    type: 'set_plugin_auto_updates',
    payload: { enabled: true },
  });
});
