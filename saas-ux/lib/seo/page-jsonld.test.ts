import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SeoCrawlPage } from '@/lib/engine/seo/facts';
import {
  businessJsonld,
  checkBusiness,
  checkFaq,
  extractPageText,
  faqJsonld,
  jsonldApplySchema,
  jsonldCandidates,
  wordCoverage,
} from './page-jsonld';

const PAGE = `
<html><body><header>Nordlicht Bakery</header><main>
<h2>Do you bake gluten free bread?</h2><p>Yes, we bake gluten free bread every Friday morning using our own sourdough.</p>
<h2>Can I order a cake for a party?</h2><p>Cakes for parties can be ordered three days ahead in the shop or by phone.</p>
<script>var secret = 'do not read';</script>
</main><footer>Nordlicht Bakery, Hauptstrasse 12, 50667 Köln. Tel +49 221 123 456. Mon-Fri 07:00-18:00. hello@nordlicht.example</footer></body></html>`;

test('page text keeps content and footer facts and drops scripts', () => {
  const text = extractPageText(PAGE);
  assert.match(text, /gluten free bread/);
  assert.match(text, /Hauptstrasse 12/);
  assert.doesNotMatch(text, /do not read/);
});

test('FAQ items must be questions the page asks, answered with the page\'s own words', () => {
  const text = extractPageText(PAGE);
  const { items, dropped } = checkFaq(
    [
      { question: 'Do you bake gluten free bread?', answer: 'Yes, we bake gluten free bread every Friday morning with our own sourdough.' },
      { question: 'Can I order a cake for a party?', answer: 'Cakes for parties can be ordered three days ahead in the shop or by phone.' },
      { question: 'Do you deliver nationwide for free?', answer: 'Yes, delivery is free across the whole country for every single order.' },
      { question: 'Do you bake gluten free bread?', answer: 'Yes, we bake gluten free bread every Friday morning with our own sourdough.' },
    ],
    text,
  );
  assert.equal(items.length, 2);
  assert.equal(dropped, 2);
});

test('a single FAQ item is not enough for FAQ markup', () => {
  const text = extractPageText(PAGE);
  const result = checkFaq([{ question: 'Do you bake gluten free bread?', answer: 'Yes, we bake gluten free bread every Friday morning with our own sourdough.' }], text);
  assert.deepEqual(result.items, []);
});

test('an answer that adds facts the page does not state is dropped', () => {
  const text = extractPageText(PAGE);
  const result = checkFaq(
    [
      { question: 'Do you bake gluten free bread?', answer: 'We certified every loaf with an international laboratory and ship worldwide within hours.' },
      { question: 'Can I order a cake for a party?', answer: 'Cakes for parties can be ordered three days ahead in the shop or by phone.' },
    ],
    text,
  );
  assert.deepEqual(result.items, []);
});

test('business details are kept only when the page shows them', () => {
  const text = extractPageText(PAGE);
  const fields = checkBusiness(
    {
      found: true,
      type: 'Bakery',
      name: 'Nordlicht Bakery',
      streetAddress: 'Hauptstrasse 12',
      postalCode: '50667',
      city: 'Köln',
      region: 'NRW',
      country: 'Germany',
      telephone: '+49 221 123 456',
      email: 'hello@nordlicht.example',
      openingHours: ['Mon-Fri 07:00-18:00', 'Sat 08:00-12:00'],
    },
    text,
  )!;
  assert.equal(fields.type, 'Bakery');
  assert.equal(fields.region, '', 'NRW is not on the page');
  assert.equal(fields.country, '', 'Germany is not on the page');
  assert.equal(fields.telephone, '+49 221 123 456');
  assert.deepEqual(fields.openingHours, ['Mon-Fri 07:00-18:00'], 'Saturday hours are not on the page');
  const node = businessJsonld(fields, 'https://example.com/contact') as { address: Record<string, string>; '@type': string };
  assert.equal(node['@type'], 'Bakery');
  assert.equal(node.address.addressLocality, 'Köln');
  assert.equal('addressRegion' in node.address, false);
});

test('an invented name, street, city or phone number rejects or drops the value', () => {
  const text = extractPageText(PAGE);
  const base = { found: true, type: 'Bakery', name: 'Nordlicht Bakery', streetAddress: 'Hauptstrasse 12', city: 'Köln', telephone: '+49 221 123 456' };
  assert.equal(checkBusiness({ ...base, name: 'Sternlicht Bakery' }, text), null);
  assert.equal(checkBusiness({ ...base, streetAddress: 'Bahnhofstrasse 5' }, text), null);
  assert.equal(checkBusiness({ ...base, city: 'Berlin' }, text), null);
  assert.equal(checkBusiness({ ...base, found: false }, text), null);
  assert.equal(checkBusiness({ ...base, telephone: '+49 30 999 999' }, text)!.telephone, '');
  assert.equal(checkBusiness({ ...base, type: 'SpaceStation' }, text)!.type, 'LocalBusiness');
});

test('the FAQ block has the schema.org shape', () => {
  const node = faqJsonld([{ question: 'Q one here?', answer: 'Answer one here.' }]) as { '@type': string; mainEntity: { acceptedAnswer: { text: string } }[] };
  assert.equal(node['@type'], 'FAQPage');
  assert.equal(node.mainEntity[0].acceptedAnswer.text, 'Answer one here.');
});

test('word coverage counts only longer words', () => {
  assert.equal(wordCoverage('the cat sat', 'anything'), 0);
  assert.equal(wordCoverage('bread every Friday', 'We bake bread every Friday'), 1);
});

const page = (path: string, over: Partial<SeoCrawlPage> = {}): SeoCrawlPage =>
  ({ url: `https://example.com${path}`, noindex: false, isHome: path === '/', questionHeadings: 0, schema: { types: [], invalidBlocks: 0, businessTypes: [], articles: [] }, ...over }) as SeoCrawlPage;

test('candidates: FAQ-style pages without FAQ markup, contact and home pages without business data', () => {
  const found = jsonldCandidates([
    page('/', { schema: { types: ['WebSite'], invalidBlocks: 0, businessTypes: [], articles: [] } }),
    page('/faq', { questionHeadings: 5 }),
    page('/faq-done', { questionHeadings: 5, schema: { types: ['FAQPage'], invalidBlocks: 0, businessTypes: [], articles: [] } }),
    page('/kontakt', { schema: { types: ['Dentist'], invalidBlocks: 0, businessTypes: ['Dentist'], articles: [] } }),
    page('/contact'),
    page('/blog/x'),
    page('/hidden-faq', { questionHeadings: 4, noindex: true }),
  ]);
  assert.deepEqual(found, [
    { path: '/', kinds: ['LocalBusiness'] },
    { path: '/faq', kinds: ['FAQPage'] },
    { path: '/contact', kinds: ['LocalBusiness'] },
  ]);
});

test('the apply body is validated', () => {
  assert.equal(jsonldApplySchema.safeParse({ kind: 'FAQPage', path: '/faq', items: [] }).success, false);
  assert.equal(jsonldApplySchema.safeParse({ kind: 'FAQPage', path: 'http://evil', items: [{ question: 'a', answer: 'b' }] }).success, false);
  assert.equal(jsonldApplySchema.safeParse({ kind: 'FAQPage', path: '/faq', items: [{ question: 'a', answer: 'b' }] }).success, true);
});
