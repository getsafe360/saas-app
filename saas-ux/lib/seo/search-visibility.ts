// lib/seo/search-visibility.ts
//
// "Discourage search engines from indexing this site" (Settings > Reading) makes WordPress
// print a robots.txt that closes the whole site and a noindex tag on every page. Sites go
// live with it still on more often than anything else in SEO. This is the pure part of the
// fix: how to tell from robots.txt whether the site is open, and what the request looks like.

import { z } from 'zod';
import { isAllowed, parseRobots, SEARCH_CRAWLERS } from '@/lib/engine/seo/robots';

export const SEARCH_VISIBILITY_ACTION_ID = 'seo-search-visibility';

/** Search crawlers the robots.txt text keeps out of the home page. An empty list means search engines may come in. */
export function blockedSearchBots(robotsText: string): string[] {
  const robots = parseRobots(robotsText);
  return SEARCH_CRAWLERS.filter((agent) => !isAllowed(robots, agent));
}

export const showSiteSchema = z.object({
  action: z.literal('show'),
  /** The owner confirmed the site is live. Nothing is changed without it. */
  confirm: z.literal(true),
});
