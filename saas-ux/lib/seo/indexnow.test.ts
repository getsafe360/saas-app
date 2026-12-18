import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexNowState, turnOnSchema, worthShowing } from './indexnow';

test('reads what the connector reports', () => {
  assert.deepEqual(indexNowState({ indexNow: { on: true, sent: 12, last: 1_700_000_000, environment: true }, searchVisible: true }), { on: true, sent: 12, last: 1_700_000_000, live: true, siteHidden: false });
  assert.deepEqual(indexNowState({ indexNow: { on: false, sent: -3, last: 0, environment: false }, searchVisible: false }), { on: false, sent: 0, last: null, live: false, siteHidden: true });
  assert.deepEqual(indexNowState(undefined), { on: false, sent: 0, last: null, live: true, siteHidden: false });
});

test('the card shows only while it is off and search engines are allowed', () => {
  assert.equal(worthShowing(indexNowState({ indexNow: { on: false }, searchVisible: true })), true);
  assert.equal(worthShowing(indexNowState({ indexNow: { on: true } })), false);
  assert.equal(worthShowing(indexNowState({ indexNow: { on: false }, searchVisible: false })), false);
});

test('switching on needs the owner’s confirmation', () => {
  assert.equal(turnOnSchema.safeParse({ action: 'turn_on' }).success, false);
  assert.equal(turnOnSchema.safeParse({ action: 'turn_on', confirm: false }).success, false);
  assert.equal(turnOnSchema.safeParse({ action: 'turn_on', confirm: true }).success, true);
});
