// lib/seo/archive-noindex.ts
//
// Date archives (/2026/12/) and, on a site with one author, the author page repeat what the blog
// already shows. Search engines index them as thin duplicates. The connector (1.28) can ask search
// engines to skip them. This is the pure part: what the connector reports, and what the request looks like.

import { z } from 'zod';

export const ARCHIVE_NOINDEX_ACTION_ID = 'seo-archive-noindex';

export interface ArchiveNoindexState {
  /** Already kept out of search results by the connector. */
  on: boolean;
  /** An SEO plugin decides which archives are indexed. */
  managedByPlugin: boolean;
  /** Search engines are asked to skip the whole site: nothing to add. */
  siteHidden: boolean;
  postCount: number;
  singleAuthor: boolean;
}

interface Environment {
  archiveNoindex?: boolean;
  seoPlugin?: string | null;
  searchVisible?: boolean;
  postCount?: number;
  singleAuthor?: boolean;
}

export function archiveNoindexState(seo: Environment | null | undefined): ArchiveNoindexState {
  const count = Number(seo?.postCount);
  return {
    on: seo?.archiveNoindex === true,
    managedByPlugin: Boolean(seo?.seoPlugin),
    siteHidden: seo?.searchVisible === false,
    postCount: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0,
    singleAuthor: seo?.singleAuthor === true,
  };
}

/** Worth showing only on a site with posts, where nothing else decides it and it is not done yet. */
export const worthShowing = (state: ArchiveNoindexState): boolean => !state.on && !state.managedByPlugin && !state.siteHidden && state.postCount > 0;

export const turnOnSchema = z.object({
  action: z.literal('turn_on'),
  /** The owner confirmed. Nothing is changed without it. */
  confirm: z.literal(true),
});
