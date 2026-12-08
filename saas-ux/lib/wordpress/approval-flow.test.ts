import assert from 'node:assert/strict';
import test from 'node:test';

import { executeWordPressActionPlan } from '@/lib/wordpress/actions';
import { createWordPressActionPlan } from '@/lib/wordpress/plan';
import type { WordPressCapabilitySummary } from '@/lib/wordpress/types';

// Plugin 1.14 holds security changes until a WordPress administrator approves
// them: /actions answers status "skipped" with pendingApproval: true.

const capabilities: WordPressCapabilitySummary = {
  read: true,
  write: true,
  themeFiles: false,
  mediaUpload: false,
  pageUpdate: false,
  rollback: true,
  raw: { securityDisableFileEditor: true },
};

const plan = () =>
  createWordPressActionPlan({
    siteId: 's1',
    capabilities,
    findings: [{ id: 'wp-file-editing', actionId: 'wordpress-disable-file-edit' }],
  });

const respondWith = (results: unknown[]) =>
  (async () => new Response(JSON.stringify({ success: true, results }), { status: 200 })) as unknown as typeof fetch;

test('a security change the plugin queued is reported as awaiting approval', async () => {
  const original = globalThis.fetch;
  const actionPlan = plan();
  const [action] = actionPlan.actions;
  try {
    globalThis.fetch = respondWith([
      {
        id: action.id,
        type: 'update_connector_setting',
        status: 'skipped',
        pendingApproval: true,
        message: 'Waiting for approval: an administrator applies this in WordPress, under GetSafe 360 AI.',
      },
    ]);
    const [result] = await executeWordPressActionPlan({ siteUrl: 'https://example.test', tokenHash: 'x', plan: actionPlan });
    assert.equal(result.status, 'skipped');
    assert.equal(result.awaitingApproval, true);
    assert.equal(result.requiresApproval, true);
    assert.equal(result.applied, false);
    assert.equal(result.rollback, null, 'nothing was changed, so there is nothing to undo');
  } finally {
    globalThis.fetch = original;
  }
});

test('a plain skip or a failure is not mistaken for approval', async () => {
  const original = globalThis.fetch;
  const actionPlan = plan();
  const [action] = actionPlan.actions;
  try {
    globalThis.fetch = respondWith([{ id: action.id, type: 'update_connector_setting', status: 'skipped', message: 'Unsupported connector setting.' }]);
    const [skipped] = await executeWordPressActionPlan({ siteUrl: 'https://example.test', tokenHash: 'x', plan: actionPlan });
    assert.equal(skipped.awaitingApproval, undefined);

    globalThis.fetch = respondWith([{ id: action.id, type: 'update_connector_setting', status: 'failed', message: 'Nothing was changed.' }]);
    const [failed] = await executeWordPressActionPlan({ siteUrl: 'https://example.test', tokenHash: 'x', plan: actionPlan });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.awaitingApproval, undefined);
  } finally {
    globalThis.fetch = original;
  }
});
