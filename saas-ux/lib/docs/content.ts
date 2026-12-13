// lib/docs/content.ts
//
// Documentation text lives in messages/Docs/<locale>.json and is loaded here,
// not through next-intl, so the long guides are not shipped with every page.

import 'server-only';
import { normalizeLocale } from '@/i18n/locales';

export type DocEntry = {
  title: string;
  text: string;
  /** Short label/value lines under the text, e.g. "Undo" → "Removes the file." */
  facts?: { label: string; value: string }[];
};

export type DocSection = {
  heading: string;
  paragraphs?: string[];
  list?: string[];
  steps?: string[];
  entries?: DocEntry[];
  table?: { head: string[]; rows: string[][] };
  /** Show the plugin download link after the section text. */
  download?: boolean;
  note?: string;
};

export type DocPage = {
  title: string;
  description: string;
  lead: string;
  sections: DocSection[];
};

export type DocsContent = {
  ui: {
    documentation: string;
    overview: string;
    readGuide: string;
    soon: string;
    comingSoon: string;
    onThisPage: string;
    download: string;
    translationNote: string;
  };
  nav: Record<string, string>;
  landing: {
    title: string;
    description: string;
    intro: string;
    cards: { id: string; title: string; description: string; badge?: string }[];
  };
  pages: Record<'seo' | 'wordpress', DocPage>;
};

export async function loadDocs(locale: string): Promise<DocsContent> {
  const code = normalizeLocale(locale);
  const mod = await import(`@/messages/Docs/${code}.json`);
  return (mod.default ?? mod) as DocsContent;
}
