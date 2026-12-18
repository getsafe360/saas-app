// lib/seo/page-cards.ts
//
// A social image per page. Posts and pages without a featured image are shared with the site-wide card
// (or the logo). The connector (1.30) can store a card per page, drawn from the page's own title.
// This is the pure part: what the connector reports, and what the request looks like.

import { z } from 'zod';
import { shareCardParams, type PageCardParams } from './share-card';
import type { WordPressSeoEnvironment } from '@/lib/wordpress/types';

export const PAGE_CARDS_ACTION_ID = 'seo-page-social-images';
/** The connector takes at most five images per request. */
export const BATCH_SIZE = 5;
/** Cards drawn per confirmation, so one click stays quick. */
export const MAX_PER_RUN = 10;

export interface PageCardCandidate {
  id: number;
  title: string;
  url: string;
}

export interface PageCardsState {
  /** Pages that already have a card from the connector. */
  count: number;
  candidates: PageCardCandidate[];
  /** Social sharing tags print the picture; without them a card would not be shown. */
  socialTagsOn: boolean;
}

export function pageCardsState(seo: Pick<WordPressSeoEnvironment, 'pageCards' | 'socialTags'> | null | undefined): PageCardsState {
  const raw = seo?.pageCards;
  const candidates = Array.isArray(raw?.candidates)
    ? raw!.candidates
        .filter((c) => Number.isInteger(c?.id) && c.id > 0 && typeof c.title === 'string' && c.title.trim() !== '' && typeof c.url === 'string')
        .map((c) => ({ id: c.id, title: c.title, url: c.url }))
    : [];
  const count = Number(raw?.count);
  return { count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0, candidates, socialTagsOn: seo?.socialTags === true };
}

/** Worth showing when there is something to draw. */
export const worthShowing = (state: PageCardsState): boolean => state.candidates.length > 0;

/** What one page's card shows: its title big, the site's name, host, colours and logo small. */
export function pageCardParams(
  candidate: Pick<PageCardCandidate, 'title'>,
  brand: { name?: string; tagline?: string; logo?: string | null } | undefined,
  siteUrl: string,
): PageCardParams {
  const site = shareCardParams(brand, siteUrl);
  const title = candidate.title.replace(/\s+/g, ' ').trim();
  return { title: title.length > 110 ? `${title.slice(0, 109).trimEnd()}…` : title, siteName: site.name, host: site.host, logo: site.logo, palette: site.palette };
}

/** The pages to draw: the owner's choice if given, else the first ones, never more than a run allows. */
export function pickPages(candidates: ReadonlyArray<PageCardCandidate>, wanted?: ReadonlyArray<number>): PageCardCandidate[] {
  const pool = wanted ? candidates.filter((c) => wanted.includes(c.id)) : [...candidates];
  return pool.slice(0, MAX_PER_RUN);
}

export function chunk<T>(items: ReadonlyArray<T>, size = BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const createSchema = z.object({
  action: z.literal('create'),
  /** The owner confirmed. Nothing is changed without it. */
  confirm: z.literal(true),
  postIds: z.array(z.number().int().positive()).max(MAX_PER_RUN).optional(),
});
