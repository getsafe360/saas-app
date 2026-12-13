// lib/seo/attachment-pages.ts
//
// Since WordPress 6.4 a core setting decides whether every file in the Media Library gets its
// own page. Sites that upgraded from an older version keep those pages: each is a thin page (one
// picture, no text) that search engines can index and that competes with the real page. This is
// the pure part: what the connector reports, and what the request looks like.

import { z } from 'zod';

export const ATTACHMENT_PAGES_ACTION_ID = 'seo-attachment-pages';

export interface AttachmentPagesState {
  /** Media files have their own pages. */
  on: boolean;
  /** WordPress 6.4 or newer: the setting exists. */
  supported: boolean;
  mediaCount: number;
}

/** Reads the connector's SEO environment (`attachmentPages` is null before WordPress 6.4). */
export function attachmentPagesState(seo: { attachmentPages?: boolean | null; mediaCount?: number } | null | undefined): AttachmentPagesState {
  const flag = seo?.attachmentPages;
  const count = Number(seo?.mediaCount);
  return {
    on: flag === true,
    supported: typeof flag === 'boolean',
    mediaCount: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0,
  };
}

/** Worth showing only when pages exist for files: with no files the setting makes no difference. */
export const worthShowing = (state: AttachmentPagesState): boolean => state.supported && state.on && state.mediaCount > 0;

export const turnOffSchema = z.object({
  action: z.literal('turn_off'),
  /** The owner confirmed that nothing on the site relies on media pages. Nothing is changed without it. */
  confirm: z.literal(true),
});
