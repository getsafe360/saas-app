// lib/seo/image-alt-ai.ts
//
// Fetches one image of the site and asks Claude to describe it for alt text. Same host only,
// SSRF-safe, size-capped. The caller checks the answer with checkAlt before showing it.

import 'server-only';

import { anthropic } from '@ai-sdk/anthropic';
import { generateObject, type LanguageModel } from 'ai';
import { STANDARD_MODEL_ID } from '@/lib/ai/constants';
import { isPublicUrlResolved } from '@/lib/net/isPublicUrlResolved';
import { fetchFollowingSafely } from '@/lib/net/safeFetch';
import { altOutputSchema, buildAltPrompt, type AltOutput } from './image-alt';

const TIMEOUT_MS = 45_000;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

// Cast needed: @ai-sdk/anthropic@3 returns LanguageModelV3 while ai@5 beta types expect V2.
const model = () => anthropic(STANDARD_MODEL_ID) as unknown as LanguageModel;

export const imageAltAvailable = (): boolean => Boolean(process.env.ANTHROPIC_API_KEY);

export type ImageFetch = { ok: true; bytes: Uint8Array; mediaType: string } | { ok: false };

export async function fetchSiteImage(siteUrl: string, src: string): Promise<ImageFetch> {
  try {
    const target = new URL(src);
    if (target.host !== new URL(siteUrl).host) return { ok: false };
    const response = await fetchFollowingSafely(target.toString(), {
      timeoutMs: 10_000,
      validate: isPublicUrlResolved,
      headers: { 'User-Agent': 'GetSafe360Bot/1.0 (+https://www.getsafe360.ai)', Accept: 'image/*' },
    });
    if (!response.ok) return { ok: false };
    const mediaType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!TYPES.has(mediaType)) return { ok: false };
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) return { ok: false };
    return { ok: true, bytes: buffer, mediaType };
  } catch {
    return { ok: false };
  }
}

export async function describeImage(input: { host: string; path: string; title: string; context: string; bytes: Uint8Array; mediaType: string }): Promise<AltOutput> {
  const { system, prompt } = buildAltPrompt(input);
  const { object } = await generateObject({
    model: model(),
    schema: altOutputSchema,
    system,
    temperature: 0,
    abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image', image: input.bytes, mediaType: input.mediaType }] }],
  });
  return object;
}
