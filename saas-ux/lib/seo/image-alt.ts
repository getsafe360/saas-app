// lib/seo/image-alt.ts
//
// Reviewed image descriptions (alt text). The crawl already counts images without an alt
// attribute; this finds them on one page, hands each to the model with its page context,
// and checks what comes back before the person sees it. An empty alt is a deliberate
// "decorative" mark and is never touched. Pure; the model call lives in image-alt-ai.ts.

import { parse } from 'node-html-parser';
import { z } from 'zod';
import type { SeoCrawlPage } from '@/lib/engine/seo/facts';

export const ALT_MIN = 5;
export const ALT_MAX = 125;
export const MAX_IMAGES_PER_PAGE = 8;
const MIN_SIDE = 60;

export interface MissingImage {
  /** Absolute address of the image on the site. */
  src: string;
  /** Heading, caption and link title near the image, to tell the model what the image is for. */
  context: string;
}

export interface AltCandidate {
  path: string;
  missing: number;
}

/** Pages of the stored crawl that have images without an alt attribute, most first. */
export function altCandidates(pages: ReadonlyArray<SeoCrawlPage>): AltCandidate[] {
  return pages
    .filter((page) => !page.noindex && page.imagesWithoutAlt > 0)
    .map((page) => ({ path: pathOf(page.url), missing: page.imagesWithoutAlt }))
    .sort((a, b) => b.missing - a.missing);
}

function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || '/';
  } catch {
    return url.startsWith('/') ? url : `/${url}`;
  }
}

const flat = (value: string | undefined | null) => (value ?? '').replace(/\s+/g, ' ').trim();

/**
 * Images of this host with no alt attribute at all. Skips empty alt (decorative), icons and
 * tracking pixels (declared sides under 60px), SVG, data: URIs and other hosts.
 */
export function findMissingAlt(html: string, pageUrl: string, siteHost: string): MissingImage[] {
  const root = parse(html, { comment: false, blockTextElements: { script: true, style: true, noscript: true, pre: true } });
  const seen = new Set<string>();
  const found: MissingImage[] = [];
  for (const img of root.querySelectorAll('img')) {
    if (img.getAttribute('alt') !== undefined) continue;
    const raw = img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || '';
    if (!raw || raw.startsWith('data:')) continue;
    let url: URL;
    try {
      url = new URL(raw, pageUrl);
    } catch {
      continue;
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.host !== siteHost) continue;
    if (/\.svg$/i.test(url.pathname)) continue;
    const sides = [img.getAttribute('width'), img.getAttribute('height')].map((v) => Number.parseInt(v ?? '', 10)).filter((n) => Number.isFinite(n));
    if (sides.some((n) => n < MIN_SIDE)) continue;
    url.hash = '';
    const src = url.toString();
    if (seen.has(src)) continue;
    seen.add(src);

    let heading = '';
    for (let node = img.parentNode; node && !heading; node = node.parentNode) {
      const near = node.querySelector?.('h1, h2, h3');
      if (near) heading = flat(near.textContent);
    }
    const caption = flat(img.closest('figure')?.querySelector('figcaption')?.textContent);
    const linkTitle = flat(img.closest('a')?.getAttribute('title'));
    const context = [heading && `Nearby heading: ${heading}`, caption && `Caption: ${caption}`, linkTitle && `Link title: ${linkTitle}`].filter(Boolean).join('. ');
    found.push({ src, context: context.slice(0, 400) });
    if (found.length >= MAX_IMAGES_PER_PAGE) break;
  }
  return found;
}

// ---- model output and checks ----

export const altOutputSchema = z.object({
  decorative: z.boolean().describe('True when the image carries no information: a divider, a background texture, a purely ornamental shape.'),
  alt: z.string().max(400).describe('The description, or an empty string when the image is decorative.'),
});
export type AltOutput = z.infer<typeof altOutputSchema>;

export function buildAltPrompt(input: { host: string; path: string; title: string; context: string }): { system: string; prompt: string } {
  const system = [
    'You write alt text for images on a website, for people who cannot see them and for search engines.',
    'Describe what the image shows, in one plain sentence of 5 to 20 words, in the language of the page.',
    'Say what matters on this page, not every detail. Name visible text in the image if it carries the meaning.',
    'Never start with "image of", "picture of", "photo of" or similar. Never guess names of people. Never invent what you cannot see.',
    'If the image is purely decorative (a divider, a texture, an ornamental shape), set decorative to true and leave alt empty.',
  ].join(' ');
  const prompt = [`Website: ${input.host}`, `Page: ${input.path}`, input.title && `Page title: ${input.title}`, input.context && input.context].filter(Boolean).join('\n');
  return { system, prompt };
}

const FILLER = /^(an?\s+)?(image|picture|photo|photograph|graphic|screenshot|icon)\s+(of|showing|shows|with)\b/i;

/** The description to show, or null when it is unusable. Never trims: a bad answer is dropped, not repaired. */
export function checkAlt(value: string): string | null {
  const alt = flat(value);
  if (alt.length < ALT_MIN || alt.length > ALT_MAX) return null;
  if (FILLER.test(alt)) return null;
  if (/[<>]/.test(alt) || /https?:\/\//i.test(alt)) return null;
  if (/^[\w-]+\.(jpe?g|png|webp|gif|avif)$/i.test(alt)) return null;
  return alt;
}

// ---- apply ----

export const altApplySchema = z.object({
  action: z.literal('apply'),
  path: z.string().min(1).max(500).regex(/^\//),
  items: z.array(z.object({ src: z.string().url().max(1000), alt: z.string().max(400) })).min(1).max(MAX_IMAGES_PER_PAGE),
});

export const altActionId = (path: string, index: number) => `seo-alt:${path.slice(0, 160)}#${index}`;

/** Last path segment of an image address, for run titles. */
export function imageName(src: string): string {
  try {
    return decodeURIComponent(new URL(src).pathname.split('/').pop() || src).slice(0, 80);
  } catch {
    return src.slice(0, 80);
  }
}

/** Whether an image still has no alt attribute in the page after the change (to tell the person if the page shows it). */
export function stillMissing(html: string, pageUrl: string, siteHost: string, srcs: ReadonlyArray<string>): Set<string> {
  const missing = new Set(
    // Wider than MAX_IMAGES_PER_PAGE on purpose: the images checked are the ones just changed.
    findMissingAltAll(html, pageUrl, siteHost),
  );
  return new Set(srcs.filter((src) => missing.has(src)));
}

function findMissingAltAll(html: string, pageUrl: string, siteHost: string): string[] {
  const out: string[] = [];
  const root = parse(html, { comment: false });
  for (const img of root.querySelectorAll('img')) {
    if (img.getAttribute('alt') !== undefined) continue;
    const raw = img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || '';
    try {
      const url = new URL(raw, pageUrl);
      if (url.host !== siteHost) continue;
      url.hash = '';
      out.push(url.toString());
    } catch {
      /* ignore */
    }
  }
  return out;
}
