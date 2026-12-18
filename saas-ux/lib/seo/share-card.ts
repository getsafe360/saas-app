// lib/seo/share-card.ts
//
// The share card: a 1200 x 630 picture with the site's name, tagline and logo,
// shown when a page without its own picture is shared. Drawn here, added to the
// site's Media Library by the connector, so the site serves it itself.

import { isPublicUrl } from '@/lib/net/isPublicUrl';

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 630;

export interface ShareCardParams {
  name: string;
  tagline: string;
  host: string;
  /** Public https address of a raster logo, or null. */
  logo: string | null;
  /** Gradient start and end. */
  palette: [string, string];
}

// Dark, high-contrast pairs: white text stays readable (contrast 7:1 or better) on every one.
const PALETTES: ReadonlyArray<[string, string]> = [
  ['#0f172a', '#1d4ed8'],
  ['#052e2b', '#0f766e'],
  ['#2e1065', '#6d28d9'],
  ['#1c1917', '#b45309'],
  ['#0c1a2e', '#0e7490'],
  ['#3b0764', '#a21caf'],
];

function hash(value: string): number {
  let h = 5381;
  for (let i = 0; i < value.length; i++) h = ((h << 5) + h + value.charCodeAt(i)) >>> 0;
  return h;
}

const clip = (value: string, max: number) => {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

/** What the card shows, from the connector's public site data. The same site always gets the same colours. */
export function shareCardParams(
  brand: { name?: string; tagline?: string; logo?: string | null } | undefined,
  siteUrl: string,
): ShareCardParams {
  let host = siteUrl;
  try {
    host = new URL(siteUrl).hostname.replace(/^www\./, '');
  } catch {
    /* keep the raw value */
  }
  const logo = brand?.logo && brand.logo.startsWith('https://') && isPublicUrl(brand.logo) ? brand.logo : null;
  return {
    name: clip(brand?.name || host, 60),
    tagline: clip(brand?.tagline ?? '', 120),
    host,
    logo,
    palette: PALETTES[hash(host) % PALETTES.length],
  };
}

/** The card as a PNG, base64 encoded for the connector. */
export async function renderShareCard(params: ShareCardParams): Promise<{ data: string; mime: 'image/png' }> {
  // Loaded when a card is drawn: the image renderer is only needed here.
  const { ImageResponse } = await import('next/og');
  const el = (type: string, style: Record<string, unknown>, children?: unknown, extra: Record<string, unknown> = {}) => ({
    type,
    props: { style, children, ...extra },
  });

  const logo = params.logo
    ? el('div', { display: 'flex', background: '#ffffff', borderRadius: 16, padding: 20, marginBottom: 40 }, [
        // The renderer needs a size up front; "contain" keeps the logo's proportions inside it.
        el('img', { width: 320, height: 96, objectFit: 'contain' }, undefined, { src: params.logo, width: 320, height: 96 }),
      ])
    : null;

  const tree = el(
    'div',
    {
      width: '100%',
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
      padding: '0 90px',
      color: '#ffffff',
      backgroundImage: `linear-gradient(135deg, ${params.palette[0]}, ${params.palette[1]})`,
    },
    [
      logo,
      el('div', { fontSize: params.name.length > 28 ? 68 : 84, fontWeight: 700, lineHeight: 1.1 }, params.name),
      params.tagline ? el('div', { fontSize: 38, marginTop: 28, opacity: 0.92, lineHeight: 1.3 }, params.tagline) : null,
      el('div', { fontSize: 30, marginTop: 44, opacity: 0.75 }, params.host),
    ].filter(Boolean),
  );

  const image = new ImageResponse(tree as never, { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT });
  return { data: Buffer.from(await image.arrayBuffer()).toString('base64'), mime: 'image/png' };
}

export interface PageCardParams {
  title: string;
  siteName: string;
  host: string;
  logo: string | null;
  palette: [string, string];
}

/** One page's card as a PNG: the page title big, the site small above it. Same size and colours as the site card. */
export async function renderPageCard(params: PageCardParams): Promise<{ data: string; mime: 'image/png' }> {
  const { ImageResponse } = await import('next/og');
  const el = (type: string, style: Record<string, unknown>, children?: unknown, extra: Record<string, unknown> = {}) => ({
    type,
    props: { style, children, ...extra },
  });
  const header = el('div', { display: 'flex', alignItems: 'center', marginBottom: 48 }, [
    params.logo
      ? el('div', { display: 'flex', background: '#ffffff', borderRadius: 12, padding: 12, marginRight: 24 }, [
          el('img', { width: 140, height: 44, objectFit: 'contain' }, undefined, { src: params.logo, width: 140, height: 44 }),
        ])
      : null,
    el('div', { fontSize: 34, fontWeight: 600, opacity: 0.92 }, params.siteName),
  ].filter(Boolean));
  const size = params.title.length > 80 ? 56 : params.title.length > 50 ? 68 : 84;
  const tree = el(
    'div',
    {
      width: '100%',
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
      padding: '0 90px',
      color: '#ffffff',
      backgroundImage: `linear-gradient(135deg, ${params.palette[0]}, ${params.palette[1]})`,
    },
    [
      header,
      el('div', { fontSize: size, fontWeight: 700, lineHeight: 1.15 }, params.title),
      el('div', { fontSize: 30, marginTop: 44, opacity: 0.75 }, params.host),
    ],
  );
  const image = new ImageResponse(tree as never, { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT });
  return { data: Buffer.from(await image.arrayBuffer()).toString('base64'), mime: 'image/png' };
}
