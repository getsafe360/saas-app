// lib/seo/indexnow.ts
//
// IndexNow lets a site tell search engines (Bing, Yandex and others, which also feed AI search) the
// moment a page is published or updated, instead of waiting for them to come by. The connector (1.37)
// sends the changed addresses once the owner has confirmed. This is the pure part: what the connector
// reports, and what the request looks like.

import { z } from 'zod';

export const INDEXNOW_ACTION_ID = 'seo-indexnow';

export interface IndexNowState {
  /** Already telling search engines about changes. */
  on: boolean;
  /** Addresses sent so far. */
  sent: number;
  /** When the last announcement left the site (unix seconds), or null. */
  last: number | null;
  /** A live site: local, development and staging copies send nothing. */
  live: boolean;
  /** Search engines are asked to skip the whole site: nothing to announce. */
  siteHidden: boolean;
}

interface Environment {
  indexNow?: { on?: boolean; sent?: number; last?: number | null; environment?: boolean };
  searchVisible?: boolean;
}

export function indexNowState(seo: Environment | null | undefined): IndexNowState {
  const sent = Number(seo?.indexNow?.sent);
  const last = Number(seo?.indexNow?.last);
  return {
    on: seo?.indexNow?.on === true,
    sent: Number.isFinite(sent) && sent > 0 ? Math.floor(sent) : 0,
    last: Number.isFinite(last) && last > 0 ? Math.floor(last) : null,
    live: seo?.indexNow?.environment !== false,
    siteHidden: seo?.searchVisible === false,
  };
}

/** Worth showing when it is not on yet and search engines are allowed on the site. */
export const worthShowing = (state: IndexNowState): boolean => !state.on && !state.siteHidden;

export const turnOnSchema = z.object({
  action: z.literal('turn_on'),
  /** The owner confirmed. Nothing is changed, and nothing is sent anywhere, without it. */
  confirm: z.literal(true),
});
