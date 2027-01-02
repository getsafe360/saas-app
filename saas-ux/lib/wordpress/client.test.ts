import assert from 'node:assert/strict';
import test from 'node:test';
import { WordPressClient } from './client';

test('pull returns an array for dense and sparse WordPress active-plugin lists', async (t) => {
  const files = ['elementor/elementor.php', 'wordpress-seo/wp-seo.php'];
  const client = new WordPressClient({ siteUrl: 'https://example.test' });
  let plugins: string[] | Record<number, string> = files;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true, plugins }));
  assert.deepEqual((await client.pull()).plugins, files);

  plugins = { 2: files[0], 7: files[1] };
  assert.deepEqual((await client.pull()).plugins, files);
});
