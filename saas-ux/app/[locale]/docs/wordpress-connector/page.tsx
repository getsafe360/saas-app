import type { Metadata } from 'next';
import { loadDocs } from '@/lib/docs/content';
import { DocArticle } from '@/components/docs/DocArticle';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const { pages } = await loadDocs(locale);
  return { title: pages.wordpress.title, description: pages.wordpress.description };
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const docs = await loadDocs(locale);
  return <DocArticle page={docs.pages.wordpress} ui={docs.ui} />;
}
