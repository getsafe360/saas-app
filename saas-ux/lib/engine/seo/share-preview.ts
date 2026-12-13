// lib/engine/seo/share-preview.ts
//
// What a link to a page looks like when it is shared: the title, description
// and picture social platforms and messengers take from its Open Graph and
// Twitter tags, with the fallbacks they apply, and what is wrong with it.
// Pure: takes the HTML, returns facts. Nothing here guesses.

import { parse } from 'node-html-parser';

export type ShareIssueCode =
  | 'no-title'
  | 'no-description'
  | 'no-image'
  | 'image-unusable'
  | 'image-not-https'
  | 'image-too-large'
  | 'title-long'
  | 'description-short'
  | 'description-long'
  | 'no-twitter-card'
  | 'no-image-size';

export interface ShareIssue {
  code: ShareIssueCode;
  level: 'fail' | 'warn';
}

export type ShareSource = 'og' | 'twitter' | 'page' | null;

export interface SharePreview {
  url: string;
  host: string;
  siteName: string;
  title: string;
  description: string;
  /** Absolute address of the share image, or null. */
  image: string | null;
  imageAlt: string;
  twitterCard: string | null;
  sources: { title: ShareSource; description: ShareSource; image: ShareSource };
  /** Facebook and LinkedIn only trust an image that declares its size. */
  imageSizeDeclared: boolean;
  issues: ShareIssue[];
}

/** What the server learned by fetching the image. */
export interface ShareImageCheck {
  ok: boolean;
  status: number | null;
  contentType: string | null;
  bytes: number | null;
}

// Platforms cut titles near 60-70 characters and descriptions near 150-200.
const TITLE_MAX = 70;
const DESCRIPTION_MIN = 50;
const DESCRIPTION_MAX = 200;
// Facebook refuses images over 8 MB.
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

const clean = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();

export function parseSharePreview(html: string, pageUrl: string): SharePreview {
  const root = parse(html);
  const meta = (attr: 'property' | 'name', key: string) =>
    clean(root.querySelectorAll('meta').find((el) => el.getAttribute(attr)?.toLowerCase() === key)?.getAttribute('content'));

  const pick = (og: string, twitter: string, page: string): [string, ShareSource] => {
    const first = meta('property', og);
    if (first) return [first, 'og'];
    const second = meta('name', twitter) || meta('property', twitter);
    if (second) return [second, 'twitter'];
    return page ? [page, 'page'] : ['', null];
  };

  const [title, titleSource] = pick('og:title', 'twitter:title', clean(root.querySelector('title')?.textContent));
  const [description, descriptionSource] = pick('og:description', 'twitter:description', meta('name', 'description'));
  const [rawImage, imageSource] = pick('og:image', 'twitter:image', '');

  let image: string | null = null;
  if (rawImage) {
    try {
      const resolved = new URL(rawImage, pageUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') image = resolved.toString();
    } catch {
      image = null;
    }
  }

  const url = meta('property', 'og:url') || pageUrl;
  let host = '';
  try {
    host = new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    host = '';
  }
  const twitterCard = meta('name', 'twitter:card') || null;
  const imageSizeDeclared = Boolean(meta('property', 'og:image:width') && meta('property', 'og:image:height'));

  const issues: ShareIssue[] = [];
  if (!title) issues.push({ code: 'no-title', level: 'fail' });
  else if (title.length > TITLE_MAX) issues.push({ code: 'title-long', level: 'warn' });
  if (!description) issues.push({ code: 'no-description', level: 'fail' });
  else if (description.length < DESCRIPTION_MIN) issues.push({ code: 'description-short', level: 'warn' });
  else if (description.length > DESCRIPTION_MAX) issues.push({ code: 'description-long', level: 'warn' });
  if (!image) issues.push({ code: rawImage ? 'image-unusable' : 'no-image', level: 'fail' });
  else {
    if (image.startsWith('http:')) issues.push({ code: 'image-not-https', level: 'warn' });
    if (!imageSizeDeclared) issues.push({ code: 'no-image-size', level: 'warn' });
  }
  if (!twitterCard) issues.push({ code: 'no-twitter-card', level: 'warn' });

  return {
    url,
    host,
    siteName: meta('property', 'og:site_name') || host,
    title,
    description,
    image,
    imageAlt: meta('property', 'og:image:alt') || meta('name', 'twitter:image:alt'),
    twitterCard,
    sources: { title: titleSource, description: descriptionSource, image: image ? imageSource : null },
    imageSizeDeclared,
    issues,
  };
}

/** Adds what fetching the image showed: it must load, be an image, and stay under Facebook's limit. */
export function withImageCheck(preview: SharePreview, check: ShareImageCheck | null): SharePreview {
  if (!preview.image || !check) return preview;
  const issues = preview.issues.filter((issue) => issue.code !== 'image-unusable' && issue.code !== 'image-too-large');
  const isImage = check.contentType?.toLowerCase().startsWith('image/') ?? false;
  if (!check.ok || !isImage) issues.unshift({ code: 'image-unusable', level: 'fail' });
  else if (check.bytes !== null && check.bytes > IMAGE_MAX_BYTES) issues.push({ code: 'image-too-large', level: 'fail' });
  return { ...preview, issues };
}
