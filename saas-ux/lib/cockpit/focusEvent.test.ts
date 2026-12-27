import assert from 'node:assert/strict';
import test from 'node:test';

import { isCategoryActive } from './focusEvent';

const here = { siteId: 's1', focus: 'security' };

test('on the cockpit the sidebar follows the category the cockpit shows', () => {
  assert.equal(isCategoryActive('security', '/en/dashboard/sites/s1/cockpit', 's1', here), true);
  assert.equal(isCategoryActive('seo', '/en/dashboard/sites/s1/cockpit', 's1', here), false);
});

test('an announcement for another site, or none, falls back to the path', () => {
  assert.equal(isCategoryActive('security', '/en/dashboard/sites/s2/cockpit', 's2', here), false);
  assert.equal(isCategoryActive('seo', '/en/dashboard/sites/s1/seo-analysis', 's1', null), true);
  assert.equal(isCategoryActive('seo', '/en/dashboard/sites/s1/cockpit', 's1', null), false);
});
