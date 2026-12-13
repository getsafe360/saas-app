import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachmentPagesState, turnOffSchema, worthShowing } from './attachment-pages';

test('reads what the connector reports', () => {
  assert.deepEqual(attachmentPagesState({ attachmentPages: true, mediaCount: 42 }), { on: true, supported: true, mediaCount: 42 });
  assert.deepEqual(attachmentPagesState({ attachmentPages: false, mediaCount: 3 }), { on: false, supported: true, mediaCount: 3 });
  assert.deepEqual(attachmentPagesState({ attachmentPages: null }), { on: false, supported: false, mediaCount: 0 });
  assert.deepEqual(attachmentPagesState(undefined), { on: false, supported: false, mediaCount: 0 });
  assert.equal(attachmentPagesState({ attachmentPages: true, mediaCount: -4 }).mediaCount, 0);
  assert.equal(attachmentPagesState({ attachmentPages: true, mediaCount: 7.9 }).mediaCount, 7);
});

test('the card shows only when media pages exist for files', () => {
  assert.equal(worthShowing(attachmentPagesState({ attachmentPages: true, mediaCount: 5 })), true);
  assert.equal(worthShowing(attachmentPagesState({ attachmentPages: true, mediaCount: 0 })), false);
  assert.equal(worthShowing(attachmentPagesState({ attachmentPages: false, mediaCount: 5 })), false);
  assert.equal(worthShowing(attachmentPagesState({ attachmentPages: null, mediaCount: 5 })), false);
});

test('switching off needs the owner’s confirmation', () => {
  assert.equal(turnOffSchema.safeParse({ action: 'turn_off' }).success, false);
  assert.equal(turnOffSchema.safeParse({ action: 'turn_off', confirm: false }).success, false);
  assert.equal(turnOffSchema.safeParse({ action: 'turn_on', confirm: true }).success, false);
  assert.equal(turnOffSchema.safeParse({ action: 'turn_off', confirm: true }).success, true);
});
