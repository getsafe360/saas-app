import test from 'node:test';
import assert from 'node:assert/strict';
import { blockedSearchBots, showSiteSchema } from './search-visibility';

test('the robots.txt WordPress prints while search engines are discouraged blocks both search bots', () => {
  assert.deepEqual(blockedSearchBots('User-agent: *\nDisallow: /\n'), ['Googlebot', 'Bingbot']);
});

test('the normal WordPress robots.txt lets them in', () => {
  assert.deepEqual(blockedSearchBots('User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n'), []);
  assert.deepEqual(blockedSearchBots(''), []);
});

test('a group for one bot is read for that bot only', () => {
  assert.deepEqual(blockedSearchBots('User-agent: Googlebot\nDisallow: /\n'), ['Googlebot']);
});

test('the request needs the owner to confirm the site is live', () => {
  assert.equal(showSiteSchema.safeParse({ action: 'show', confirm: true }).success, true);
  assert.equal(showSiteSchema.safeParse({ action: 'show' }).success, false);
  assert.equal(showSiteSchema.safeParse({ action: 'show', confirm: false }).success, false);
  assert.equal(showSiteSchema.safeParse({ action: 'show', confirm: 'yes' }).success, false);
});
