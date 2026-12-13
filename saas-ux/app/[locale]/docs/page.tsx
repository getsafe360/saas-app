// saas-ux/app/[locale]/docs/page.tsx
import type { Metadata } from 'next';
import { Link } from '@/navigation';
import { loadDocs } from '@/lib/docs/content';

const HREFS: Record<string, string | null> = {
  seo: '/docs/seo',
  wordpress: '/docs/wordpress-connector',
};

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const docs = await loadDocs(locale);
  return { title: docs.landing.title, description: docs.landing.description };
}

export default async function DocsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const docs = await loadDocs(locale);
  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {docs.landing.title}
        </h1>
        <p className="mt-3 text-base text-slate-600 dark:text-slate-400 max-w-2xl">{docs.landing.intro}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {docs.landing.cards.map((card) => {
          const href = HREFS[card.id] ?? null;
          return (
            <div
              key={card.id}
              className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] p-5 flex flex-col gap-2"
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{card.title}</h2>
                {(card.badge || !href) && (
                  <span
                    className={`shrink-0 text-xs font-medium px-2 py-0.5 rounded-full ${
                      href
                        ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400'
                        : 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400'
                    }`}
                  >
                    {href ? card.badge : docs.ui.soon}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 flex-1">{card.description}</p>
              {href ? (
                <Link href={href} className="mt-1 text-sm font-medium text-sky-600 dark:text-sky-400 hover:underline">
                  {docs.ui.readGuide} →
                </Link>
              ) : (
                <span className="mt-1 text-sm text-slate-400 dark:text-slate-500">{docs.ui.comingSoon}</span>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
