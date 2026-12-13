import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'pt'];
const load = (locale: string) =>
  JSON.parse(readFileSync(join(process.cwd(), 'messages', 'Docs', `${locale}.json`), 'utf8'));

function strings(node: unknown, path = ''): [string, string][] {
  if (typeof node === 'string') return [[path, node]];
  if (Array.isArray(node)) return node.flatMap((n, i) => strings(n, `${path}[${i}]`));
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([k, v]) => strings(v, `${path}.${k}`));
  }
  return [];
}

// Markers that must survive translation: code spans, bold spans, links.
const markers = (s: string) => ({
  code: (s.match(/`[^`]+`/g) ?? []).sort().join('|'),
  bold: (s.match(/\*\*/g) ?? []).length,
  link: (s.match(/\]\(https:\/\/[^)\s]+\)/g) ?? []).join('|'),
});

test('every docs locale has the same shape as English, with no empty text', () => {
  const en = strings(load('en'));
  for (const locale of LOCALES.slice(1)) {
    const other = strings(load(locale));
    assert.deepEqual(other.map(([p]) => p), en.map(([p]) => p), `${locale}: keys differ`);
    for (const [path, text] of other) assert.ok(text.trim().length > 0, `${locale}${path} is empty`);
  }
});

test('translations keep code spans, bold markers and links', () => {
  const en = strings(load('en'));
  for (const locale of LOCALES.slice(1)) {
    const other = new Map(strings(load(locale)));
    for (const [path, text] of en) {
      assert.deepEqual(markers(other.get(path) ?? ''), markers(text), `${locale}${path}`);
    }
  }
});

test('docs pages use only https links', () => {
  for (const locale of LOCALES) {
    for (const [path, text] of strings(load(locale))) {
      assert.ok(!/\]\((?!https:\/\/)/.test(text), `${locale}${path} has a non-https link`);
    }
  }
});
