// components/docs/DocArticle.tsx
import { PLUGIN_ZIP_PATH } from '@/lib/wordpress/plugin-version';
import type { DocPage, DocsContent } from '@/lib/docs/content';
import { Inline } from './Inline';

export function slugify(heading: string): string {
  return heading
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function DocArticle({ page, ui }: { page: DocPage; ui: DocsContent['ui'] }) {
  return (
    <article className="prose prose-slate dark:prose-invert max-w-none">
      <h1>{page.title}</h1>
      <p className="lead"><Inline text={page.lead} /></p>

      <nav aria-label={ui.onThisPage} className="not-prose my-6 rounded-xl border border-slate-200 dark:border-white/10 p-4">
        <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400 mb-2">
          {ui.onThisPage}
        </p>
        <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
          {page.sections.map((s) => (
            <li key={s.heading}>
              <a href={`#${slugify(s.heading)}`} className="text-sky-600 dark:text-sky-400 hover:underline">
                {s.heading}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {page.sections.map((s) => (
        <section key={s.heading}>
          <h2 id={slugify(s.heading)}>{s.heading}</h2>
          {s.paragraphs?.map((p) => <p key={p}><Inline text={p} /></p>)}
          {s.list && <ul>{s.list.map((x) => <li key={x}><Inline text={x} /></li>)}</ul>}
          {s.steps && <ol>{s.steps.map((x) => <li key={x}><Inline text={x} /></li>)}</ol>}
          {s.download && (
            <p>
              <a href={PLUGIN_ZIP_PATH} download>{ui.download}: {PLUGIN_ZIP_PATH.split('/').pop()}</a>
            </p>
          )}
          {s.entries?.map((e) => (
            <div key={e.title} className="not-prose my-4 rounded-xl border border-slate-200 dark:border-white/10 p-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{e.title}</h3>
              <p className="mt-1 text-sm text-slate-700 dark:text-slate-300"><Inline text={e.text} /></p>
              {e.facts && (
                <dl className="mt-3 grid gap-1 text-sm">
                  {e.facts.map((f) => (
                    <div key={f.label} className="flex gap-2">
                      <dt className="shrink-0 font-medium text-slate-500 dark:text-slate-400 min-w-24">{f.label}</dt>
                      <dd className="text-slate-700 dark:text-slate-300"><Inline text={f.value} /></dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          ))}
          {s.table && (
            <div className="not-prose overflow-x-auto my-4">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-white/10 text-left">
                    {s.table.head.map((h) => <th key={h} className="py-2 pr-4 font-semibold text-slate-900 dark:text-slate-100">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                  {s.table.rows.map((row) => (
                    <tr key={row.join('|')}>
                      {row.map((cell, i) => (
                        <td key={i} className="py-2 pr-4 text-slate-700 dark:text-slate-300"><Inline text={cell} /></td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {s.note && <p className="text-sm text-slate-500 dark:text-slate-400"><Inline text={s.note} /></p>}
        </section>
      ))}
    </article>
  );
}
