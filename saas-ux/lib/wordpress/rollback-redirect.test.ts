import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRollbackRequest } from './rollback';

test('the inverse of a redirect names the old address and the previous target or null', () => {
  const none = parseRollbackRequest({ id: 'r', type: 'set_redirect', payload: { from: '/old', to: null, restore: true } });
  assert.deepEqual(none, { id: 'r', type: 'set_redirect', payload: { from: '/old', to: null, restore: true } });
  const before = parseRollbackRequest({ id: 'r', type: 'set_redirect', payload: { from: '/old', to: '/was-here' } });
  assert.deepEqual(before?.payload, { from: '/old', to: '/was-here', restore: true });
});

test('an inverse with a host, a protocol-relative address or no old address is refused', () => {
  const bad = (payload: Record<string, unknown>) => parseRollbackRequest({ id: 'r', type: 'set_redirect', payload });
  assert.equal(bad({ to: null }), null);
  assert.equal(bad({ from: 'old', to: null }), null);
  assert.equal(bad({ from: '//evil.test', to: null }), null);
  assert.equal(bad({ from: '/old', to: 'https://evil.test' }), null);
  assert.equal(bad({ from: '/old' }), null);
});
