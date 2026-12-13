// saas-ux/app/[locale]/docs/layout.tsx
// Docs section layout; text comes from messages/Docs/<locale>.json.
import type { ReactNode } from 'react';
import { Link } from '@/navigation';
import { loadDocs } from '@/lib/docs/content';

const NAV: { id: string; href: string; live: boolean }[] = [
  { id: 'overview', href: '/docs', live: true },
  { id: 'seo', href: '/docs/seo', live: true },
  { id: 'wordpress', href: '/docs/wordpress-connector', live: true },
  { id: 'gettingStarted', href: '/docs/getting-started', live: false },
  { id: 'api', href: '/docs/api', live: false },
  { id: 'security', href: '/docs/security', live: false },
  { id: 'performance', href: '/docs/performance', live: false },
  { id: 'accessibility', href: '/docs/accessibility', live: false },
];

export default async function DocsLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const docs = await loadDocs(locale);
  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
      <div className="flex flex-col lg:flex-row gap-10">
        <aside className="lg:w-56 shrink-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400 mb-3">
            {docs.ui.documentation}
          </p>
          <nav className="flex flex-col gap-0.5">
            {NAV.map((item) =>
              item.live ? (
                <Link
                  key={item.id}
                  href={item.href}
                  className="px-2 py-1.5 text-sm rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
                >
                  {docs.nav[item.id]}
                </Link>
              ) : (
                <span key={item.id} className="px-2 py-1.5 text-sm text-slate-400 dark:text-slate-500 select-none">
                  {docs.nav[item.id]}
                  <span className="ml-2 text-xs bg-slate-100 dark:bg-white/10 text-slate-400 rounded px-1.5 py-0.5">
                    {docs.ui.soon}
                  </span>
                </span>
              ),
            )}
          </nav>
        </aside>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
