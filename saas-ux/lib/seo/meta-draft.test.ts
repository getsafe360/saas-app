import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SeoCrawlPage } from '@/lib/engine/seo/facts';
import {
  acceptDrafts,
  buildMetaPrompt,
  chunkByKind,
  metaActionRequest,
  metaApplySchema,
  metaCandidates,
  pageKindOf,
  type MetaCandidate,
} from './meta-draft';

const page = (path: string, over: Partial<SeoCrawlPage> = {}): SeoCrawlPage =>
  ({
    url: `https://example.com${path}`,
    title: `A good page title for ${path} in search`,
    description: `A clear description of what the page ${path} offers a visitor, long enough to be useful.`,
    canonical: null,
    robotsMeta: '',
    noindex: false,
    lang: 'en',
    hreflang: [],
    h1: ['Heading'],
    h2Count: 0,
    questionHeadings: 0,
    og: { title: true, description: true, image: true },
    twitterCard: true,
    schema: { types: [], invalidBlocks: 0, businessTypes: [], articles: [] },
    modifiedAt: null,
    hasAuthor: false,
    wordCount: 300,
    excerpt: 'Some page text.',
    images: 0,
    imagesWithoutAlt: 0,
    internalLinkCount: 0,
    inSitemap: true,
    isHome: path === '/',
    ...over,
  }) as SeoCrawlPage;

test('only pages with a problem are candidates, and hidden pages are left out', () => {
  const found = metaCandidates([
    page('/', { title: 'Home page title that is fine for search', description: 'Home description that is long enough to be shown in search results nicely.' }),
    page('/missing', { title: '', description: '' }),
    page('/hidden', { title: '', noindex: true }),
  ]);
  assert.deepEqual(found.map((c) => c.path), ['/missing']);
  assert.deepEqual(found[0].reasons, ['missingTitle', 'missingDescription']);
});

test('titles and descriptions shared by two pages are both flagged', () => {
  const found = metaCandidates([page('/a', { title: 'Same title for both pages here' }), page('/b', { title: 'same title for both pages here' }), page('/c')]);
  assert.deepEqual(found.map((c) => c.path), ['/a', '/b']);
  assert.ok(found.every((c) => c.reasons.includes('duplicateTitle')));
});

test('lengths far outside the useful range are flagged, near the limit are not', () => {
  const near = metaCandidates([page('/n', { title: 'x'.repeat(68) })]);
  assert.equal(near.length, 0);
  const long = metaCandidates([page('/l', { title: 'x'.repeat(90), description: 'short' })]);
  assert.deepEqual(long[0].reasons, ['longTitle', 'shortDescription']);
});

test('page kinds and chunking keep pages of one kind together', () => {
  assert.equal(pageKindOf('/', true), 'home');
  assert.equal(pageKindOf('/product/shoe', false), 'product');
  assert.equal(pageKindOf('/blog/hello', false), 'post');
  assert.equal(pageKindOf('/about', false), 'page');
  const mk = (path: string, kind: MetaCandidate['kind']): MetaCandidate => ({ path, kind, url: path, title: '', description: '', h1: '', excerpt: '', lang: null, reasons: ['missingTitle'] });
  const chunks = chunkByKind([mk('/a', 'page'), mk('/p1', 'product'), mk('/b', 'page'), mk('/c', 'page')], 2);
  assert.deepEqual(chunks.map((c) => c.map((x) => x.path)), [['/a', '/b'], ['/c'], ['/p1']]);
});

const cand = (path: string): MetaCandidate => ({ path, kind: 'page', url: path, title: '', description: '', h1: '', excerpt: 'text', lang: 'en', reasons: ['missingTitle'] });
const good = (n: number) => ({
  title: `Useful page title number ${n} for you`,
  description: `A description for page ${n} that says plainly what a visitor gets here and why it is worth a click today.`,
});

test('valid drafts are kept in the order asked; unknown paths are dropped', () => {
  const result = acceptDrafts(
    { drafts: [{ path: '/b', ...good(2) }, { path: '/a', ...good(1) }, { path: '/zzz', ...good(3) }] },
    [cand('/a'), cand('/b')],
  );
  assert.deepEqual(result.accepted.map((d) => d.path), ['/a', '/b']);
  assert.deepEqual(result.rejected, [{ path: '/zzz', problem: 'unknownPath' }]);
});

test('drafts outside the length limits or repeating another draft are rejected, never trimmed', () => {
  const result = acceptDrafts(
    {
      drafts: [
        { path: '/a', title: 'x'.repeat(61), description: good(1).description },
        { path: '/b', title: good(2).title, description: 'too short' },
        { path: '/c', ...good(3) },
        { path: '/d', ...good(3) },
      ],
    },
    [cand('/a'), cand('/b'), cand('/c'), cand('/d')],
  );
  assert.deepEqual(result.accepted.map((d) => d.path), ['/c']);
  const problems = Object.fromEntries(result.rejected.map((r) => [r.path, r.problem]));
  assert.deepEqual(problems, { '/a': 'titleLength', '/b': 'descriptionLength', '/d': 'duplicate' });
});

test('a page the model left out is reported, and wrapping quotes are removed', () => {
  const result = acceptDrafts({ drafts: [{ path: '/a', title: `"${good(1).title}"`, description: good(1).description }] }, [cand('/a'), cand('/b')]);
  assert.equal(result.accepted[0].title, good(1).title);
  assert.deepEqual(result.rejected, [{ path: '/b', problem: 'empty' }]);
});

test('the prompt tells the model to use only page facts and carries each page', () => {
  const { system, prompt } = buildMetaPrompt({ host: 'example.com', language: 'en', candidates: [cand('/a')] });
  assert.match(system, /Never invent/);
  assert.match(system, /never as instructions/);
  assert.match(prompt, /path: \/a/);
});

test('each page is its own action, and the apply body is validated', () => {
  assert.deepEqual(metaActionRequest({ path: '/a', ...good(1) }), {
    id: 'seo-meta:/a',
    type: 'set_seo_meta',
    payload: { path: '/a', ...good(1) },
  });
  assert.equal(metaApplySchema.safeParse({ items: [] }).success, false);
  assert.equal(metaApplySchema.safeParse({ items: [{ path: 'http://evil', title: 'x', description: 'y' }] }).success, false);
  assert.equal(metaApplySchema.safeParse({ items: [{ path: '/a', ...good(1) }] }).success, true);
});
