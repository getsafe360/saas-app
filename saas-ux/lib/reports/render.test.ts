import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { IntlMessageFormat } from 'intl-messageformat';
import { AUTOMATIC_FIXER_IDS } from '@/lib/engine/fixers/catalog';
import { WORDPRESS_RULES } from '@/lib/engine/wordpress/rules';
import { SECURITY_HEADER_RULES } from '@/lib/engine/security/headers';
import { SEO_GEO_RULES } from '@/lib/engine/seo/rules';
import { PAGE_SCAN_RULES } from '@/lib/engine/page/rules';
import type { VisibilityRun } from '@/lib/ai-visibility/types';
import type { AppliedChange } from '@/lib/wordpress/applied-changes';
import { buildAiSearchReport, buildReportContent, periodTrend, reportFilename } from './content';
import { DEFAULT_BRAND, renderHtml, renderMarkdown } from './render';
import { resolveBrand } from './brand';
import { REPORT_LOCALES, reportText } from './text';

const root = path.resolve(__dirname, '../..');
const load = (dir: string, locale: string) => JSON.parse(readFileSync(path.join(root, 'messages', dir, `${locale}.json`), 'utf8'));
const textFor = (locale: (typeof REPORT_LOCALES)[number]) =>
  reportText(locale, load('Reports', locale).Reports, load('Findings', locale).Findings);

const now = new Date('2026-11-11T10:00:00Z');
const change = (overrides: Partial<AppliedChange>): AppliedChange => ({
  runId: 'r', actionId: 'wordpress-disable-xmlrpc', findingIds: ['wp-xmlrpc'], title: 'Disable XML-RPC',
  state: 'active', appliedAt: '2026-11-01T09:00:00Z', undoneAt: null, undoable: true, permanent: false, approvedInWordPress: false, ...overrides,
});

const content = buildReportContent({
  site: { host: 'sk-rent.de', url: 'https://sk-rent.de/' },
  generatedAt: now,
  periodDays: 30,
  scores: { overall: 89, performance: 96, security: 81, seo: 92, accessibility: 100, content: 100 },
  wordpressHealth: { before: 62, now: 88 },
  changes: [
    change({ runId: 'a' }),
    change({ runId: 'b', findingIds: ['sec-referrer-policy'], title: 'Security headers', state: 'unverified', appliedAt: '2026-11-03T09:00:00Z' }),
    change({ runId: 'c', state: 'undone' }),
    change({ runId: 'd', appliedAt: '2026-08-01T09:00:00Z' }),
  ],
  openIssues: [
    { id: 'sec-version-disclosure', severity: 'low' },
    { id: 'wp-xmlrpc', severity: 'medium' },
    { id: 'sec-csp', severity: 'medium' },
  ],
  cspTestSince: new Date('2026-11-05T00:00:00Z'),
});

test('a grouped change lists every finding it fixed, and none of them stays open', () => {
  const grouped = buildReportContent({
    site: { host: 'x.de', url: 'https://x.de/' }, generatedAt: now, periodDays: 30, scores: { overall: 90 },
    wordpressHealth: null, cspTestSince: null,
    changes: [change({ actionId: 'security-headers', findingIds: ['sec-nosniff', 'sec-frame-options'], title: 'Security headers' })],
    openIssues: [{ id: 'sec-frame-options', severity: 'medium' }, { id: 'sec-csp', severity: 'medium' }],
  });
  assert.deepEqual(grouped.fixes.map((fix) => fix.findingId), ['sec-nosniff', 'sec-frame-options']);
  assert.deepEqual(grouped.openIssues.map((issue) => issue.id), ['sec-csp']);
});

test('agency branding fills the footer', () => {
  const brand = resolveBrand('agency', true, {
    companyName: 'Webagentur Berlin',
    logoUrl: null,
    config: { colors: { primary: '#0f766e' }, contact: { website: 'https://webagentur.berlin', email: 'hallo@webagentur.berlin' }, footerText: 'Fragen? Rufen Sie uns an.' },
  });
  const html = renderHtml(content, textFor('de'), brand);
  assert.match(html, /Webagentur Berlin · webagentur\.berlin · hallo@webagentur\.berlin/);
  assert.match(html, /Fragen\? Rufen Sie uns an\./);
  assert.match(html, /#0f766e/);
  assert.doesNotMatch(html, /GetSafe 360/);
  // Pro cannot white-label, whatever is stored.
  assert.equal(resolveBrand('pro', true, null).poweredBy, true);
});

test('only an embedded image can appear as the logo', () => {
  const remote = renderHtml(content, textFor('en'), { ...DEFAULT_BRAND, logoUrl: 'https://169.254.169.254/logo.png' });
  assert.doesNotMatch(remote, /<img/);
  const embedded = renderHtml(content, textFor('en'), { ...DEFAULT_BRAND, logoUrl: 'data:image/png;base64,AAAA' });
  assert.match(embedded, /<img src="data:image\/png;base64,AAAA"/);
});

test('keeps changes from the period that are still in place, oldest first', () => {
  assert.deepEqual(content.fixes.map((fix) => fix.findingId), ['wp-xmlrpc', 'sec-referrer-policy']);
  assert.equal(content.fixes[1].unverified, true);
});

test('a fixed finding is not listed as open, and open issues are ordered by severity', () => {
  assert.deepEqual(content.openIssues.map((issue) => issue.id), ['sec-csp', 'sec-version-disclosure']);
});

test('markdown report in German says what was fixed and why', () => {
  const md = renderMarkdown(content, textFor('de'), DEFAULT_BRAND);
  assert.match(md, /^# Website-Pflegebericht/);
  assert.match(md, /2 Verbesserungen in diesem Zeitraum/);
  assert.match(md, /WordPress-Zustand: 62 → 88\/100/);
  assert.match(md, /Schließt eine alte Schnittstelle/);
  assert.match(md, /Content-Security-Policy im Nur-Bericht-Modus/);
  assert.match(md, /Bereitgestellt von GetSafe 360 AI/);
});

test('white-label leaves GetSafe 360 out and escapes HTML', () => {
  const brand = { companyName: 'Agentur <Berlin>', logoUrl: null, primaryColor: 'red;}', poweredBy: false };
  const html = renderHtml(content, textFor('fr'), brand);
  assert.doesNotMatch(html, /GetSafe 360/);
  assert.match(html, /Agentur &lt;Berlin&gt;/);
  assert.match(html, /#2563eb/);
  assert.match(html, /<html lang="fr">/);
  assert.doesNotMatch(renderMarkdown(content, textFor('fr'), brand), /GetSafe 360/);
});

test('every automatic fix has a "why it matters" in every language, and all messages parse', () => {
  const automatic = [...WORDPRESS_RULES, ...SECURITY_HEADER_RULES, ...SEO_GEO_RULES, ...PAGE_SCAN_RULES]
    .filter((rule) => rule.fix && AUTOMATIC_FIXER_IDS.has(rule.fix.fixerId))
    .map((rule) => rule.id);
  const reference = load('Reports', 'en').Reports;
  const keys = (node: any, prefix = ''): string[] =>
    Object.entries(node).flatMap(([k, v]) => (typeof v === 'string' ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`)));
  for (const locale of REPORT_LOCALES) {
    const catalog = load('Reports', locale).Reports;
    for (const id of [...automatic, 'sec-csp']) assert.equal(typeof catalog.document.why[id], 'string', `${locale}: why.${id}`);
    assert.deepEqual(keys(catalog).sort(), keys(reference).sort(), locale);
    for (const key of keys(catalog)) {
      const message = key.split('.').reduce((node: any, part) => node[part], catalog);
      new IntlMessageFormat(message, locale).getAst();
    }
    // Renders without missing-message errors in every language, with and without the AI search section.
    renderMarkdown(content, textFor(locale), DEFAULT_BRAND);
    renderMarkdown(withAi, textFor(locale), DEFAULT_BRAND);
    renderHtml(withAi, textFor(locale), DEFAULT_BRAND);
  }
});

test('file names are safe and dated', () => {
  assert.equal(reportFilename('www.sk-rent.de', now, 'pdf'), 'sk-rent.de-report-2026-11-11.pdf');
  assert.equal(reportFilename('a/b', now, 'markdown'), 'a-b-report-2026-11-11.md');
});

test('a CSP that is switched on is reported differently from the test', () => {
  const enforced = buildReportContent({
    site: { host: 'x.de', url: 'https://x.de/' }, generatedAt: now, periodDays: 30, scores: { overall: 90 },
    wordpressHealth: null, cspTestSince: new Date('2026-11-08T00:00:00Z'), cspEnforced: true, openIssues: [],
    changes: [
      change({ runId: 't', actionId: 'security-csp-report-only', findingIds: ['sec-csp'], appliedAt: '2026-11-01T09:00:00Z' }),
      change({ runId: 'e', actionId: 'security-csp-enforce', findingIds: ['sec-csp'], appliedAt: '2026-11-08T09:00:00Z' }),
    ],
  });
  const md = renderMarkdown(enforced, textFor('en'), DEFAULT_BRAND);
  assert.match(md, /tested in report-only mode, to learn what the site loads/);
  assert.match(md, /now tells browsers which servers may run code/);
  assert.match(md, /a Content-Security-Policy is switched on/);
});

const run = (checkedAt: string, score: number, results: VisibilityRun['results']): VisibilityRun => ({ checkedAt, score, trigger: 'weekly', tokensUsed: 0, results });
const result = (question: string, cited: boolean, mentioned: boolean, otherSources: Array<{ host: string; count: number }> = [], error?: 'ANSWER_FAILED') => ({
  questionId: question, question, cited, mentioned, foundInSearch: cited, citedUrls: [], otherSources, excerpt: '', searches: 2, ...(error ? { error } : {}),
});
const aiSearch = buildAiSearchReport({
  periodStart: new Date('2026-10-12T10:00:00Z'),
  scoreHistory: [
    { checkedAt: '2026-11-10T00:00:00Z', geo: 74, seo: 88 },
    { checkedAt: '2026-10-20T00:00:00Z', geo: 60, seo: 85 },
    { checkedAt: '2026-10-01T00:00:00Z', geo: 41, seo: 80 },
  ],
  visibilityRuns: [
    run('2026-11-09T00:00:00Z', 50, [
      result('Beste Bäckerei in Mitte?', true, true, [{ host: 'tripadvisor.de', count: 1 }]),
      result('Sauerteigbrot | Berlin?', false, true, [{ host: 'tripadvisor.de', count: 1 }, { host: 'tip-berlin.de', count: 1 }]),
      result('Hochzeitstorte?', false, false, [], 'ANSWER_FAILED'),
    ]),
    run('2026-10-26T00:00:00Z', 25, []),
  ],
});
const withAi = { ...content, aiSearch };

test('AI search: the period starts from the last point before it, failed answers are left out', () => {
  assert.deepEqual(aiSearch?.geo, { before: 41, now: 74 }, 'the check before the period is the baseline');
  assert.deepEqual(aiSearch?.visibility?.score, { before: 25, now: 50 }, 'no run before the period: the oldest inside it');
  assert.deepEqual(aiSearch?.visibility?.questions.map((q) => q.outcome), ['cited', 'mentioned']);
  assert.deepEqual(aiSearch?.visibility?.competitors[0], { host: 'tripadvisor.de', questions: 2 });
  assert.equal(periodTrend([{ checkedAt: '2026-11-01T00:00:00Z' }], new Date('2026-10-01T00:00:00Z'))?.before, null, 'one point: no change to show');
  assert.equal(buildAiSearchReport({ periodStart: now, scoreHistory: [], visibilityRuns: [] }), null);
});

test('AI search section in the report, Markdown and PDF', () => {
  const md = renderMarkdown(withAi, textFor('en'), DEFAULT_BRAND);
  assert.match(md, /## AI search & visibility/);
  assert.match(md, /- \*\*AI search readiness \(GEO\):\*\* 41 → 74\/100/);
  assert.match(md, /- AI visibility: 25 → 50\/100/, 'in the summary too');
  assert.match(md, /\| Sauerteigbrot \\\| Berlin\? \| Named, not linked \|/, 'pipes escaped in the table');
  assert.match(md, /Sites cited instead: tripadvisor\.de, tip-berlin\.de/);
  assert.ok(!renderMarkdown(content, textFor('en'), DEFAULT_BRAND).includes('AI search & visibility'), 'no data, no section');
  const html = renderHtml(withAi, textFor('de'), DEFAULT_BRAND);
  assert.match(html, /<h2>KI-Suche &amp; Sichtbarkeit<\/h2>/);
  assert.match(html, /Als Quelle zitiert/);
});
