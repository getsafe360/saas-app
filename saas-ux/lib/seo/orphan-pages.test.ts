import assert from 'node:assert/strict';
import test from 'node:test';
import { findOrphans, pathKey, readPage, type ReadPage } from './orphan-pages';

const page = (path: string, title: string, links: string[], noindex = false): ReadPage => ({ path, title, links, noindex });

test('pathKey ignores query, hash, trailing slash and host case', () => {
  assert.equal(pathKey('https://Example.com/About/?x=1#top', 'https://example.com/'), '/About');
  assert.equal(pathKey('/', 'https://example.com/'), '/');
  assert.equal(pathKey('mailto:a@b.c', 'https://example.com/'), null);
});

test('readPage lists internal links once, without self links, files and admin addresses', () => {
  const html = `<html><head><title> Home </title><meta name="robots" content="max-image-preview:large"></head><body>
    <a href="/about/">About</a><a href="https://example.com/about">About again</a><a href="/wp-admin/">Admin</a>
    <a href="/files/menu.pdf">Menu</a><a href="https://other.com/x">Other</a><a href="#top">Top</a><a href="/">Self</a>
    <a href="https://www.example.com/blog/post-1/?utm=1">Post</a></body></html>`;
  const result = readPage(html, 'https://example.com/')!;
  assert.equal(result.title, 'Home');
  assert.equal(result.noindex, false);
  assert.deepEqual(result.links.sort(), ['/about', '/blog/post-1']);
});

test('readPage notes noindex pages', () => {
  assert.equal(readPage('<html><head><meta name="robots" content="noindex, follow"></head></html>', 'https://example.com/x/')!.noindex, true);
});

test('findOrphans finds pages nothing links to, never the home page, and suggests related pages', () => {
  const pages = [
    page('/', 'Bakery Berlin', ['/menu', '/blog/sourdough-bread']),
    page('/menu', 'Our bread menu', ['/']),
    page('/blog/sourdough-bread', 'How to bake sourdough bread', ['/']),
    page('/blog/rye-bread-guide', 'Rye bread guide for beginners', []),
    page('/impressum', 'Imprint', []),
  ];
  const orphans = findOrphans(pages);
  assert.deepEqual(orphans.map((o) => o.path), ['/blog/rye-bread-guide', '/impressum']);
  const rye = orphans[0];
  assert.deepEqual(rye.suggestions.map((s) => s.path), ['/blog/sourdough-bread', '/menu'], 'pages that share words with it, best first');
  assert.deepEqual(orphans[1].suggestions, [], 'no related page, no invented suggestion');
});

test('a page linked from another page is not an orphan, and noindex pages are never suggested or listed', () => {
  const pages = [
    page('/', 'Home', ['/a']),
    page('/a', 'Garden tools', ['/b']),
    page('/b', 'Garden tools for kids', []),
    page('/c', 'Garden tools sale', [], true),
    page('/d', 'Garden tools care', []),
  ];
  const orphans = findOrphans(pages);
  assert.deepEqual(orphans.map((o) => o.path), ['/d'], 'a noindex page nothing links to is on purpose');
  assert.ok(orphans.every((o) => !o.suggestions.some((s) => s.path === '/c')));
});
