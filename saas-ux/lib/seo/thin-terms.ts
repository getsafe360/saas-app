// lib/seo/thin-terms.ts
//
// A tag or category with one or two posts repeats those posts on its own page, which search engines index
// as a near-duplicate. The connector (1.31) can ask search engines to skip those pages. This is the pure
// part: what the connector reports, and what the request looks like.

import { z } from 'zod';

export const THIN_TERMS_ACTION_ID = 'seo-thin-term-noindex';

export interface ThinTermsState {
  /** Already kept out of search results by the connector. */
  on: boolean;
  /** An SEO plugin decides which pages are indexed. */
  managedByPlugin: boolean;
  /** Search engines are asked to skip the whole site: nothing to add. */
  siteHidden: boolean;
  count: number;
  minPosts: number;
  examples: string[];
}

interface Environment {
  thinTermNoindex?: boolean;
  seoPlugin?: string | null;
  searchVisible?: boolean;
  thinTerms?: { count?: number; minPosts?: number; examples?: unknown };
}

export function thinTermsState(seo: Environment | null | undefined): ThinTermsState {
  const count = Number(seo?.thinTerms?.count);
  const min = Number(seo?.thinTerms?.minPosts);
  const examples = Array.isArray(seo?.thinTerms?.examples)
    ? (seo!.thinTerms!.examples as unknown[]).filter((e): e is string => typeof e === 'string' && e.trim() !== '').slice(0, 5)
    : [];
  return {
    on: seo?.thinTermNoindex === true,
    managedByPlugin: Boolean(seo?.seoPlugin),
    siteHidden: seo?.searchVisible === false,
    count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0,
    minPosts: Number.isFinite(min) && min > 0 ? Math.floor(min) : 3,
    examples,
  };
}

/** Worth showing when thin pages exist, nothing else decides it, and it is not done yet. */
export const worthShowing = (state: ThinTermsState): boolean => !state.on && !state.managedByPlugin && !state.siteHidden && state.count > 0;

export const turnOnSchema = z.object({
  action: z.literal('turn_on'),
  /** The owner confirmed. Nothing is changed without it. */
  confirm: z.literal(true),
});
