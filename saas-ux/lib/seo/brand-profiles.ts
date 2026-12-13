// lib/seo/brand-profiles.ts
//
// Official profiles of the business on other sites (Facebook, LinkedIn, YouTube, Wikipedia…),
// the `sameAs` list of its Organization markup. Search and AI engines use it to tell that the
// site, the social accounts and a Wikipedia entry are one and the same business.
// This finds the profile links a site's own home page already shows, reduces each to the
// profile address (never a share button or a single post), and checks what the person sends
// back. Pure; fetching lives in the route.

import { parse } from 'node-html-parser';
import { z } from 'zod';

export const MAX_PROFILES = 10;

export type Network = 'facebook' | 'instagram' | 'linkedin' | 'x' | 'youtube' | 'tiktok' | 'pinterest' | 'github' | 'threads' | 'wikipedia' | 'wikidata' | 'crunchbase';

const HOSTS: Record<string, Network> = {
  'facebook.com': 'facebook', 'fb.com': 'facebook', 'instagram.com': 'instagram', 'linkedin.com': 'linkedin',
  'x.com': 'x', 'twitter.com': 'x', 'youtube.com': 'youtube', 'tiktok.com': 'tiktok', 'pinterest.com': 'pinterest',
  'github.com': 'github', 'threads.net': 'threads', 'wikipedia.org': 'wikipedia', 'wikidata.org': 'wikidata', 'crunchbase.com': 'crunchbase',
};

/** First path segments that are features of the network, not a profile. */
const RESERVED = new Set([
  'share', 'sharer', 'sharer.php', 'intent', 'dialog', 'plugins', 'tr', 'login', 'signup', 'home', 'explore', 'search', 'hashtag', 'i', 'p', 'reel', 'reels',
  'stories', 'watch', 'embed', 'results', 'feed', 'sharing', 'sharearticle', 'cws', 'pin', 'topics', 'about', 'privacy', 'terms', 'settings', 'help', 'policies',
  'groups', 'events', 'marketplace', 'photo', 'photo.php', 'permalink.php', 'story.php', 'hashtag', 'gaming', 'ads',
]);

const hostKey = (host: string): string | null => {
  const bare = host.toLowerCase().replace(/^(www|m|mobile|web|[a-z]{2})\./, '');
  return HOSTS[bare] ? bare : null;
};

export interface Profile {
  network: Network;
  /** https address of the profile, without query string or trailing slash. */
  url: string;
}

/** The profile an address stands for, or null when it is a share button, a post, a feature page or another site. */
export function cleanProfileUrl(value: string): Profile | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const key = hostKey(url.hostname);
  if (!key) return null;
  const network = HOSTS[key];
  const segments = url.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  const first = (segments[0] ?? '').toLowerCase();
  const done = (host: string, path: string): Profile => ({ network, url: `https://${host}${path}`.replace(/\/+$/, '') });
  const safe = (s: string) => /^[A-Za-z0-9._\-@+%~]{1,100}$/.test(s);

  switch (network) {
    case 'linkedin': {
      if (!['company', 'in', 'school', 'showcase'].includes(first) || !segments[1] || !safe(segments[1])) return null;
      return done('www.linkedin.com', `/${first}/${segments[1]}`);
    }
    case 'youtube': {
      if (first.startsWith('@') && safe(segments[0])) return done('www.youtube.com', `/${segments[0]}`);
      if (['channel', 'c', 'user'].includes(first) && segments[1] && safe(segments[1])) return done('www.youtube.com', `/${first}/${segments[1]}`);
      return null;
    }
    case 'tiktok':
    case 'threads':
      return first.startsWith('@') && safe(segments[0]) ? done(network === 'tiktok' ? 'www.tiktok.com' : 'www.threads.net', `/${segments[0]}`) : null;
    case 'wikipedia': {
      if (first !== 'wiki' || !segments[1] || /^(Special|Talk|File|Category|Help):/i.test(segments[1])) return null;
      return done(url.hostname.toLowerCase(), `/wiki/${encodeURIComponent(segments[1])}`);
    }
    case 'wikidata':
      return first === 'wiki' && /^Q\d+$/.test(segments[1] ?? '') ? done('www.wikidata.org', `/wiki/${segments[1]}`) : null;
    case 'crunchbase':
      return first === 'organization' && segments[1] && safe(segments[1]) ? done('www.crunchbase.com', `/organization/${segments[1]}`) : null;
    case 'facebook': {
      if (first === 'profile.php' && /^\d{5,}$/.test(url.searchParams.get('id') ?? '')) return done('www.facebook.com', `/profile.php?id=${url.searchParams.get('id')}`);
      if (!first || RESERVED.has(first) || !safe(segments[0])) return null;
      return done('www.facebook.com', `/${segments[0]}`);
    }
    default: {
      // instagram, x, pinterest, github: the account is the first segment.
      if (!first || RESERVED.has(first) || !safe(segments[0])) return null;
      const host = network === 'instagram' ? 'www.instagram.com' : network === 'x' ? 'x.com' : network === 'pinterest' ? 'www.pinterest.com' : 'github.com';
      return done(host, `/${segments[0]}`);
    }
  }
}

/** Profiles linked anywhere on the page, once each, in page order. */
export function extractProfiles(html: string): Profile[] {
  const root = parse(html, { comment: false, blockTextElements: { script: true, style: true, noscript: true, pre: true } });
  const seen = new Set<string>();
  const out: Profile[] = [];
  for (const a of root.querySelectorAll('a')) {
    const href = a.getAttribute('href');
    if (!href) continue;
    const profile = cleanProfileUrl(href);
    const key = profile?.url.toLowerCase();
    if (!profile || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(profile);
    if (out.length >= MAX_PROFILES) break;
  }
  return out;
}

/** `sameAs` values of Organization-like nodes in the page's JSON-LD (to tell the person what the page really carries). */
export function organizationSameAs(html: string): string[] {
  const root = parse(html, { comment: false, blockTextElements: { script: true, style: true, noscript: true, pre: true } });
  const found = new Set<string>();
  const visit = (value: unknown, depth = 0) => {
    if (depth > 8 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach((v) => visit(v, depth + 1));
    const node = value as Record<string, unknown>;
    const same = node.sameAs;
    if (Array.isArray(same)) same.forEach((u) => typeof u === 'string' && found.add(u));
    else if (typeof same === 'string') found.add(same);
    for (const child of Object.values(node)) visit(child, depth + 1);
  };
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      visit(JSON.parse(script.textContent));
    } catch {
      /* an invalid block is reported elsewhere */
    }
  }
  return [...found];
}

export const profilesApplySchema = z.object({
  action: z.literal('apply'),
  urls: z.array(z.string().url().max(300)).min(1).max(MAX_PROFILES),
});

/** What the person sent, reduced to known profile addresses; anything else is dropped. */
export function acceptProfiles(urls: ReadonlyArray<string>): string[] {
  const out: string[] = [];
  for (const raw of urls) {
    const profile = cleanProfileUrl(raw);
    if (profile && !out.includes(profile.url)) out.push(profile.url);
  }
  return out;
}

/** The stored list with the new profiles added, never more than MAX_PROFILES, never a duplicate. */
export function mergeSameAs(current: ReadonlyArray<string>, added: ReadonlyArray<string>): string[] {
  const out = [...current];
  for (const url of added) if (!out.some((u) => u.toLowerCase() === url.toLowerCase())) out.push(url);
  return out.slice(0, MAX_PROFILES);
}
